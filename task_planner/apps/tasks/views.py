import json
from django.contrib.auth.mixins import LoginRequiredMixin
from django.http import JsonResponse
from django.shortcuts import get_object_or_404, render
from django.template.loader import render_to_string
from django.utils import timezone
from django.views import View
from django.views.generic import CreateView, UpdateView, DeleteView

from .forms import TaskForm
from .models import Task, ExecutionHistory
from apps.goals.models import Goal
from apps.ml.predictor import DurationPredictor
from apps.schedule.scheduler import TaskScheduler


class BoardView(LoginRequiredMixin, View):
    def get(self, request):
        tasks = Task.objects.filter(user=request.user).select_related('goal')
        columns = {
            'new': list(tasks.filter(status=Task.STATUS_NEW)),
            'planned': list(tasks.filter(status=Task.STATUS_PLANNED)),
            'in_progress': list(tasks.filter(status=Task.STATUS_IN_PROGRESS)),
            'done': list(tasks.filter(status=Task.STATUS_DONE)),
        }
        form = TaskForm()
        goals = Goal.objects.filter(user=request.user)
        return render(request, 'board/index.html', {
            'columns': columns,
            'form': form,
            'goals': goals,
        })


class TaskCreateView(LoginRequiredMixin, View):
    def post(self, request):
        try:
            data = json.loads(request.body)
        except (json.JSONDecodeError, Exception):
            data = request.POST.dict()

        form = TaskForm(data)
        if form.is_valid():
            task = form.save(commit=False)
            task.user = request.user
            task.save()

            if task.status == Task.STATUS_PLANNED and task.estimated_duration:
                scheduler = TaskScheduler(request.user)
                scheduler.schedule_task(task)

            task_html = render_to_string('board/_task_card.html', {'task': task}, request=request)
            return JsonResponse({'success': True, 'task_html': task_html, 'task_id': task.id})
        return JsonResponse({'success': False, 'errors': form.errors})


class TaskUpdateView(LoginRequiredMixin, View):
    def post(self, request, pk):
        task = get_object_or_404(Task, pk=pk, user=request.user)
        try:
            data = json.loads(request.body)
        except (json.JSONDecodeError, Exception):
            data = request.POST.dict()

        form = TaskForm(data, instance=task)
        if form.is_valid():
            task = form.save()
            task_html = render_to_string('board/_task_card.html', {'task': task}, request=request)
            return JsonResponse({'success': True, 'task_html': task_html})
        return JsonResponse({'success': False, 'errors': form.errors})


class TaskDeleteView(LoginRequiredMixin, View):
    def post(self, request, pk):
        task = get_object_or_404(Task, pk=pk, user=request.user)
        task.delete()
        return JsonResponse({'success': True})


class TaskStatusView(LoginRequiredMixin, View):
    def post(self, request):
        try:
            data = json.loads(request.body)
        except (json.JSONDecodeError, Exception):
            data = request.POST.dict()

        task_id = data.get('task_id')
        new_status = data.get('status')

        if not task_id or not new_status:
            return JsonResponse({'success': False, 'error': 'Missing task_id or status'})

        valid_statuses = [s[0] for s in Task.STATUS_CHOICES]
        if new_status not in valid_statuses:
            return JsonResponse({'success': False, 'error': 'Invalid status'})

        task = get_object_or_404(Task, pk=task_id, user=request.user)
        task.status = new_status
        task.save(update_fields=['status', 'updated_at'])

        scheduled_start = None
        scheduled_end = None
        is_overdue_risk = task.is_overdue_risk

        if new_status == Task.STATUS_PLANNED and task.estimated_duration:
            scheduler = TaskScheduler(request.user)
            result = scheduler.schedule_task(task)
            if result:
                scheduled_start, scheduled_end, is_overdue_risk = result
                scheduled_start = scheduled_start.isoformat() if scheduled_start else None
                scheduled_end = scheduled_end.isoformat() if scheduled_end else None

        return JsonResponse({
            'success': True,
            'scheduled_start': scheduled_start,
            'scheduled_end': scheduled_end,
            'is_overdue_risk': is_overdue_risk,
        })


class TaskCompleteView(LoginRequiredMixin, View):
    def post(self, request):
        try:
            data = json.loads(request.body)
        except (json.JSONDecodeError, Exception):
            data = request.POST.dict()

        task_id = data.get('task_id')
        actual_duration = data.get('actual_duration')

        task = get_object_or_404(Task, pk=task_id, user=request.user)

        task.status = Task.STATUS_DONE
        task.completed_at = timezone.now()
        if actual_duration:
            try:
                task.actual_duration = int(actual_duration)
            except (ValueError, TypeError):
                pass
        task.save()

        correction_factor = None
        if task.estimated_duration and task.actual_duration:
            correction_factor = task.actual_duration / task.estimated_duration

        ExecutionHistory.objects.update_or_create(
            task=task,
            defaults={
                'user': request.user,
                'category': task.category,
                'estimated_duration': task.estimated_duration or None,
                'actual_duration': task.actual_duration or None,
                'correction_factor': correction_factor,
                'completed_at': task.completed_at,
            }
        )

        if task.goal:
            task.goal.check_achieved()

        scheduler = TaskScheduler(request.user)
        scheduler.reschedule_all()

        return JsonResponse({'success': True})


class TaskAssignGoalView(LoginRequiredMixin, View):
    def post(self, request):
        try:
            data = json.loads(request.body)
        except (json.JSONDecodeError, Exception):
            data = request.POST.dict()

        task_id = data.get('task_id')
        goal_id = data.get('goal_id')
        goal_title = data.get('goal_title', '').strip()

        task = get_object_or_404(Task, pk=task_id, user=request.user)

        if goal_id:
            goal = get_object_or_404(Goal, pk=goal_id, user=request.user)
        elif goal_title:
            goal, _ = Goal.objects.get_or_create(
                user=request.user,
                title=goal_title,
                defaults={'description': ''}
            )
        else:
            return JsonResponse({'success': False, 'error': 'No goal specified'})

        task.goal = goal
        task.save(update_fields=['goal', 'updated_at'])

        return JsonResponse({'success': True, 'goal_title': goal.title, 'goal_id': goal.id})


class TaskPredictTimeView(LoginRequiredMixin, View):
    def post(self, request):
        try:
            data = json.loads(request.body)
        except (json.JSONDecodeError, Exception):
            data = request.POST.dict()

        category = data.get('category', '')
        try:
            estimated_duration = int(data.get('estimated_duration', 0))
        except (ValueError, TypeError):
            return JsonResponse({'success': False, 'error': 'Invalid estimated_duration'})

        if not category or not estimated_duration:
            return JsonResponse({'success': False, 'error': 'Missing category or estimated_duration'})

        predictor = DurationPredictor(request.user)
        predicted_duration, factor, has_enough_data = predictor.predict(category, estimated_duration)

        if has_enough_data:
            message = f'На основе истории: обычно тратите в {factor:.1f}x от оценки.'
        else:
            message = 'Недостаточно данных для предсказания (нужно минимум 5 выполненных задач этой категории).'

        return JsonResponse({
            'success': True,
            'predicted_duration': predicted_duration,
            'factor': round(factor, 2),
            'has_enough_data': has_enough_data,
            'message': message,
        })


class TaskRecommendView(LoginRequiredMixin, View):
    def get(self, request):
        now = timezone.now()

        # Priority 1: overdue high-priority tasks
        task = Task.objects.filter(
            user=request.user,
            status__in=[Task.STATUS_NEW, Task.STATUS_PLANNED, Task.STATUS_IN_PROGRESS],
            priority=Task.PRIORITY_HIGH,
            deadline__lt=now,
        ).first()
        if task:
            return JsonResponse({
                'task_id': task.id,
                'title': task.title,
                'reason': 'Просрочена высокоприоритетная задача!',
            })

        # Priority 2: tasks scheduled for now
        task = Task.objects.filter(
            user=request.user,
            status=Task.STATUS_PLANNED,
            scheduled_start__lte=now,
            scheduled_end__gte=now,
        ).first()
        if task:
            return JsonResponse({
                'task_id': task.id,
                'title': task.title,
                'reason': 'Сейчас запланировано время для этой задачи.',
            })

        # Priority 3: in progress tasks
        task = Task.objects.filter(
            user=request.user,
            status=Task.STATUS_IN_PROGRESS,
        ).first()
        if task:
            return JsonResponse({
                'task_id': task.id,
                'title': task.title,
                'reason': 'Задача уже в работе — продолжайте!',
            })

        # Priority 4: high priority new tasks with nearest deadline
        task = Task.objects.filter(
            user=request.user,
            status=Task.STATUS_NEW,
            priority=Task.PRIORITY_HIGH,
        ).order_by('deadline').first()
        if task:
            return JsonResponse({
                'task_id': task.id,
                'title': task.title,
                'reason': 'Высокоприоритетная задача требует внимания.',
            })

        # Priority 5: any planned task
        task = Task.objects.filter(
            user=request.user,
            status__in=[Task.STATUS_NEW, Task.STATUS_PLANNED],
        ).order_by('deadline').first()
        if task:
            return JsonResponse({
                'task_id': task.id,
                'title': task.title,
                'reason': 'Ближайшая задача по сроку.',
            })

        return JsonResponse({'task_id': None, 'message': 'Все задачи выполнены! Отличная работа.'})


class TaskDetailView(LoginRequiredMixin, View):
    def get(self, request, pk):
        task = get_object_or_404(Task, pk=pk, user=request.user)
        return JsonResponse({
            'id': task.id,
            'title': task.title,
            'description': task.description,
            'category': task.category,
            'priority': task.priority,
            'status': task.status,
            'deadline': task.deadline.isoformat() if task.deadline else None,
            'estimated_duration': task.estimated_duration,
            'actual_duration': task.actual_duration,
            'scheduled_start': task.scheduled_start.isoformat() if task.scheduled_start else None,
            'scheduled_end': task.scheduled_end.isoformat() if task.scheduled_end else None,
            'goal_id': task.goal_id,
            'goal_title': task.goal.title if task.goal else None,
            'is_overdue_risk': task.is_overdue_risk,
            'created_at': task.created_at.isoformat(),
            'priority_color': task.priority_color,
            'status_label': task.status_label,
        })


class TaskRescheduleView(LoginRequiredMixin, View):
    def post(self, request, pk):
        from datetime import timedelta
        from django.utils.dateparse import parse_datetime
        task = get_object_or_404(Task, pk=pk, user=request.user)
        try:
            data = json.loads(request.body)
        except (json.JSONDecodeError, Exception):
            data = {}

        scheduled_start_str = data.get('scheduled_start')
        if not scheduled_start_str:
            return JsonResponse({'success': False, 'error': 'scheduled_start обязателен'})

        scheduled_start = parse_datetime(scheduled_start_str)
        if not scheduled_start:
            return JsonResponse({'success': False, 'error': 'Неверный формат даты'})

        # Make aware if naive
        if timezone.is_naive(scheduled_start):
            scheduled_start = timezone.make_aware(scheduled_start)

        now = timezone.now()
        if scheduled_start < now:
            return JsonResponse({'success': False, 'error': 'Нельзя запланировать на прошедшее время'})

        duration = task.estimated_duration or 60
        scheduled_end = scheduled_start + timedelta(minutes=duration)

        task.scheduled_start = scheduled_start
        task.scheduled_end = scheduled_end
        if task.status == Task.STATUS_NEW:
            task.status = Task.STATUS_PLANNED
        task.save(update_fields=['scheduled_start', 'scheduled_end', 'status', 'updated_at'])

        return JsonResponse({
            'success': True,
            'scheduled_start': task.scheduled_start.isoformat(),
            'scheduled_end': task.scheduled_end.isoformat(),
        })

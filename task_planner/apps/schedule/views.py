import json
from django.contrib.auth.mixins import LoginRequiredMixin
from django.http import JsonResponse
from django.shortcuts import get_object_or_404, render
from django.views import View

from .models import TimeSlot
from apps.tasks.models import Task


class ScheduleView(LoginRequiredMixin, View):
    def get(self, request):
        time_slots = TimeSlot.objects.filter(user=request.user)
        planned_tasks = Task.objects.filter(
            user=request.user,
            scheduled_start__isnull=False,
            status__in=[Task.STATUS_PLANNED, Task.STATUS_IN_PROGRESS],
        ).select_related('goal')

        from django.utils import timezone
        from datetime import timedelta
        today = timezone.now().date()
        monday = today - timedelta(days=today.weekday())
        week_days = [monday + timedelta(days=i) for i in range(7)]

        tasks_by_day = {i: [] for i in range(7)}
        for task in planned_tasks:
            day_idx = task.scheduled_start.weekday()
            tasks_by_day[day_idx].append(task)

        hours = list(range(6, 24))

        return render(request, 'schedule/index.html', {
            'time_slots': time_slots,
            'week_days': week_days,
            'tasks_by_day': tasks_by_day,
            'hours': hours,
            'today': today,
            'planned_tasks': planned_tasks,
        })


class SettingsView(LoginRequiredMixin, View):
    def get(self, request):
        time_slots = TimeSlot.objects.filter(user=request.user)
        return render(request, 'settings/index.html', {
            'time_slots': time_slots,
        })


class TimeSlotListView(LoginRequiredMixin, View):
    def get(self, request):
        slots = TimeSlot.objects.filter(user=request.user)
        data = [
            {
                'id': s.id,
                'day_of_week': s.day_of_week,
                'day_name': s.get_day_of_week_display(),
                'start_time': s.start_time.strftime('%H:%M'),
                'end_time': s.end_time.strftime('%H:%M'),
                'duration_minutes': s.duration_minutes,
            }
            for s in slots
        ]
        return JsonResponse({'success': True, 'slots': data})


class TimeSlotCreateView(LoginRequiredMixin, View):
    def post(self, request):
        try:
            data = json.loads(request.body)
        except (json.JSONDecodeError, Exception):
            data = request.POST.dict()

        day_of_week = data.get('day_of_week')
        start_time = data.get('start_time')
        end_time = data.get('end_time')

        if day_of_week is None or not start_time or not end_time:
            return JsonResponse({'success': False, 'error': 'Все поля обязательны'})

        try:
            day_of_week = int(day_of_week)
        except (ValueError, TypeError):
            return JsonResponse({'success': False, 'error': 'Неверный день недели'})

        if day_of_week not in range(7):
            return JsonResponse({'success': False, 'error': 'День недели должен быть от 0 до 6'})

        try:
            from datetime import time as time_type
            start_parts = start_time.split(':')
            end_parts = end_time.split(':')
            start_t = time_type(int(start_parts[0]), int(start_parts[1]))
            end_t = time_type(int(end_parts[0]), int(end_parts[1]))
        except (ValueError, IndexError):
            return JsonResponse({'success': False, 'error': 'Неверный формат времени'})

        if start_t >= end_t:
            return JsonResponse({'success': False, 'error': 'Время начала должно быть раньше времени окончания'})

        slot = TimeSlot.objects.create(
            user=request.user,
            day_of_week=day_of_week,
            start_time=start_t,
            end_time=end_t,
        )

        return JsonResponse({
            'success': True,
            'slot': {
                'id': slot.id,
                'day_of_week': slot.day_of_week,
                'day_name': slot.get_day_of_week_display(),
                'start_time': slot.start_time.strftime('%H:%M'),
                'end_time': slot.end_time.strftime('%H:%M'),
                'duration_minutes': slot.duration_minutes,
            }
        })


class TimeSlotDeleteView(LoginRequiredMixin, View):
    def post(self, request, pk):
        slot = get_object_or_404(TimeSlot, pk=pk, user=request.user)
        slot.delete()
        return JsonResponse({'success': True})

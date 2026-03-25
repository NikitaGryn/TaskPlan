"""
AI Task Scheduler
=================
Расставляет задачи в расписании в оптимальном порядке на основе:
  - Приоритета задачи (high / medium / low)
  - Срочности дедлайна (насколько задача заполняет оставшееся до дедлайна время)
  - Предсказанной длительности (корректируется по истории выполнения)

Модель «обучается» автоматически: каждое выполнение задачи добавляет запись
в ExecutionHistory, откуда DurationPredictor считает поправочный коэффициент
для каждой категории. При следующем вызове schedule_all() новые коэффициенты
уже учитываются.
"""

from django.utils import timezone


class AITaskScheduler:

    # Базовые веса приоритетов
    PRIORITY_WEIGHTS = {
        'high':   3.0,
        'medium': 1.5,
        'low':    0.5,
    }

    def __init__(self, user):
        self.user = user
        self._predictor = None

    # ── вспомогательные ─────────────────────────────────────────────────────

    @property
    def predictor(self):
        if self._predictor is None:
            from apps.ml.predictor import DurationPredictor
            self._predictor = DurationPredictor(self.user)
        return self._predictor

    def predict_duration(self, task):
        """
        Вернуть предсказанную длительность (мин).
        Если истории < 10 записей — вернуть исходную оценку.
        """
        estimated = task.estimated_duration or 60
        predicted, _factor, has_data = self.predictor.predict(
            task.category, estimated, priority=task.priority
        )
        return predicted if has_data else estimated

    # ── скоринг ─────────────────────────────────────────────────────────────

    def score_task(self, task, predicted_duration=None):
        """
        Приоритетный балл задачи. Чем выше — тем раньше ставить в слот.

        score = priority_weight + deadline_urgency

        deadline_urgency = 10 * (predicted_hours / hours_remaining)
          → если осталось мало времени и задача длинная — срочность растёт.
          → ограничен сверху 15 (иначе перекосит при дедлайне «прямо сейчас»).
        """
        now = timezone.now()
        duration_min = predicted_duration or self.predict_duration(task)

        # 1. Приоритет
        p = self.PRIORITY_WEIGHTS.get(task.priority, 1.0)

        # 2. Срочность дедлайна
        d = 0.0
        if task.deadline:
            hours_left = max(0.25, (task.deadline - now).total_seconds() / 3600)
            task_hours = duration_min / 60
            d = min(15.0, (task_hours / hours_left) * 10)

        return round(p + d, 4)

    # ── планирование ────────────────────────────────────────────────────────

    def schedule_all(self):
        """
        Пересчитать расписание для всех активных задач:
          1. Вычислить предсказанную длительность каждой задачи (история обучения).
          2. Рассчитать приоритетный балл.
          3. Отсортировать по баллу (убывание).
          4. Запланировать в порядке убывания важности.

        Возвращает список [(task, score, predicted_min), ...].
        """
        from apps.tasks.models import Task
        from apps.schedule.scheduler import TaskScheduler

        tasks = list(Task.objects.filter(
            user=self.user,
            status__in=[Task.STATUS_NEW, Task.STATUS_PLANNED, Task.STATUS_IN_PROGRESS],
            estimated_duration__isnull=False,
        ))

        if not tasks:
            return []

        # Собрать данные для каждой задачи
        scored = []
        for task in tasks:
            predicted = self.predict_duration(task)
            score = self.score_task(task, predicted_duration=predicted)
            scored.append((task, score, predicted))

        # Сортировка: наиболее важные вперёд
        scored.sort(key=lambda x: x[1], reverse=True)

        # Сброс текущего расписания
        for task, _, _ in scored:
            task.scheduled_start = None
            task.scheduled_end = None
            task.save(update_fields=['scheduled_start', 'scheduled_end', 'updated_at'])

        # Планирование в порядке приоритета.
        # Временно подменяем estimated_duration предсказанным значением —
        # update_fields в TaskScheduler не сохраняет estimated_duration,
        # поэтому изменение остаётся только в памяти.
        base = TaskScheduler(self.user)
        for task, score, predicted in scored:
            task.estimated_duration = predicted
            base.schedule_task(task)

        return scored

    def schedule_single(self, task):
        """
        Запланировать одну задачу с учётом предсказанной длительности.
        После планирования задачи пересчитать порядок всех остальных.
        """
        return self.schedule_all()

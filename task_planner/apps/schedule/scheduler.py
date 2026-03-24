from datetime import datetime, timedelta, date
from django.utils import timezone


class TaskScheduler:
    """Greedy scheduler: assigns nearest available time slot to a task."""

    def __init__(self, user):
        self.user = user

    def schedule_task(self, task):
        """Find nearest free slot and assign it.

        Returns (scheduled_start, scheduled_end, is_overdue_risk) or None.
        """
        if not task.estimated_duration:
            return None

        from apps.schedule.models import TimeSlot
        from apps.tasks.models import Task

        time_slots = list(TimeSlot.objects.filter(user=self.user))
        if not time_slots:
            # No time slots configured — use default 9:00-20:00 every day
            from datetime import time as time_type

            class DefaultSlot:
                def __init__(self, day):
                    self.day_of_week = day
                    self.start_time = time_type(9, 0)
                    self.end_time = time_type(20, 0)

            time_slots = [DefaultSlot(d) for d in range(7)]

        now = timezone.now()
        deadline = task.deadline
        duration = timedelta(minutes=task.estimated_duration)

        # Look ahead up to 60 days
        search_until = now + timedelta(days=60)

        # Collect already-scheduled blocks (other tasks)
        scheduled_blocks = list(
            Task.objects.filter(
                user=self.user,
                scheduled_start__isnull=False,
                scheduled_end__isnull=False,
            ).exclude(pk=task.pk).exclude(status='done').values_list('scheduled_start', 'scheduled_end')
        )

        free_slots = self._get_free_slots(now, search_until, time_slots, scheduled_blocks)

        scheduled_start = None
        scheduled_end = None
        is_overdue_risk = False

        for slot_start, slot_end in free_slots:
            slot_duration = slot_end - slot_start
            if slot_duration >= duration:
                scheduled_start = slot_start
                scheduled_end = slot_start + duration
                break

        if scheduled_start is None:
            # No free slot found — mark risk
            is_overdue_risk = True
        elif deadline and scheduled_end and scheduled_end > deadline:
            is_overdue_risk = True

        task.scheduled_start = scheduled_start
        task.scheduled_end = scheduled_end
        task.is_overdue_risk = is_overdue_risk
        task.save(update_fields=['scheduled_start', 'scheduled_end', 'is_overdue_risk', 'updated_at'])

        return scheduled_start, scheduled_end, is_overdue_risk

    def reschedule_all(self):
        """Reschedule all non-done tasks for user."""
        from apps.tasks.models import Task

        tasks = Task.objects.filter(
            user=self.user,
            status__in=[Task.STATUS_PLANNED, Task.STATUS_IN_PROGRESS],
            estimated_duration__isnull=False,
        ).order_by('deadline', '-priority')

        # Clear scheduling for all tasks first to avoid conflicts
        for task in tasks:
            task.scheduled_start = None
            task.scheduled_end = None
            task.save(update_fields=['scheduled_start', 'scheduled_end', 'updated_at'])

        for task in tasks:
            self.schedule_task(task)

    def _get_free_slots(self, from_dt, until_dt, time_slots, scheduled_blocks):
        """Return list of (start, end) datetime tuples that are free."""
        free_slots = []

        # Generate all time-slot windows between from_dt and until_dt
        all_windows = []
        current_date = from_dt.date()
        end_date = until_dt.date()

        while current_date <= end_date:
            day_of_week = current_date.weekday()
            for slot in time_slots:
                if slot.day_of_week == day_of_week:
                    slot_start = timezone.make_aware(
                        datetime.combine(current_date, slot.start_time)
                    )
                    slot_end = timezone.make_aware(
                        datetime.combine(current_date, slot.end_time)
                    )
                    if slot_end <= from_dt:
                        continue
                    if slot_start < from_dt:
                        slot_start = from_dt
                    if slot_start >= until_dt:
                        continue
                    if slot_start < slot_end:
                        all_windows.append((slot_start, slot_end))
            current_date += timedelta(days=1)

        all_windows.sort(key=lambda x: x[0])

        # Subtract scheduled blocks from windows
        for window_start, window_end in all_windows:
            # Find all blocks that overlap with this window
            overlapping = [
                (bs, be) for bs, be in scheduled_blocks
                if bs < window_end and be > window_start
            ]
            overlapping.sort(key=lambda x: x[0])

            current = window_start
            for block_start, block_end in overlapping:
                if block_start > current:
                    free_slots.append((current, min(block_start, window_end)))
                current = max(current, block_end)

            if current < window_end:
                free_slots.append((current, window_end))

        return free_slots

class DurationPredictor:
    """Predicts task duration based on execution history using correction factor."""

    MIN_SAMPLES = 5

    def __init__(self, user):
        self.user = user

    def predict(self, category, estimated_duration):
        """Returns (predicted_duration, factor, has_enough_data)."""
        history = self._get_history(category)

        if len(history) < self.MIN_SAMPLES:
            return estimated_duration, 1.0, False

        # Calculate average correction factor from history
        factors = [h.correction_factor for h in history]
        avg_factor = sum(factors) / len(factors)

        predicted = round(estimated_duration * avg_factor)
        return predicted, avg_factor, True

    def _get_history(self, category):
        """Get execution history for category."""
        from apps.tasks.models import ExecutionHistory
        return list(
            ExecutionHistory.objects.filter(
                user=self.user,
                category=category,
            ).order_by('-completed_at')[:50]
        )

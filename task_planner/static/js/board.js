/**
 * Board (Kanban) functionality for TaskPlanner
 */

const COLUMNS = ['new', 'planned', 'in_progress', 'done'];
let taskModal = null;
let completeModal = null;
let assignGoalModal = null;

document.addEventListener('DOMContentLoaded', () => {
    // Initialize modals
    taskModal = new bootstrap.Modal(document.getElementById('taskModal'));
    completeModal = new bootstrap.Modal(document.getElementById('completeModal'));
    assignGoalModal = new bootstrap.Modal(document.getElementById('assignGoalModal'));

    // Initialize SortableJS on each column
    COLUMNS.forEach(status => {
        const el = document.getElementById(`column-${status}`);
        if (!el) return;

        Sortable.create(el, {
            group: 'tasks',
            animation: 150,
            ghostClass: 'task-ghost',
            chosenClass: 'task-chosen',
            dragClass: 'task-drag',
            handle: '.task-card',
            onEnd: async (evt) => {
                const taskEl = evt.item;
                const taskId = taskEl.dataset.taskId;
                const newStatus = evt.to.dataset.status;
                const oldStatus = evt.from.dataset.status;

                if (newStatus === oldStatus) return;

                // Update counters
                updateColumnCount(oldStatus);
                updateColumnCount(newStatus);
                updateEmptyPlaceholders(oldStatus);
                updateEmptyPlaceholders(newStatus);

                const result = await apiPost('/api/tasks/status/', {
                    task_id: parseInt(taskId),
                    status: newStatus,
                });

                if (result.success) {
                    taskEl.dataset.status = newStatus;
                    // Update scheduled info on card if available
                    if (result.scheduled_start) {
                        updateCardSchedule(taskEl, result.scheduled_start, result.scheduled_end);
                    }
                    if (result.is_overdue_risk) {
                        addOverdueRiskBadge(taskEl);
                    } else {
                        removeOverdueRiskBadge(taskEl);
                    }
                } else {
                    // Revert: move back to original column
                    const originalCol = document.getElementById(`column-${oldStatus}`);
                    originalCol.appendChild(taskEl);
                    taskEl.dataset.status = oldStatus;
                    updateColumnCount(oldStatus);
                    updateColumnCount(newStatus);
                    updateEmptyPlaceholders(oldStatus);
                    updateEmptyPlaceholders(newStatus);
                    showAlert('Ошибка изменения статуса задачи', 'danger');
                }
            },
        });
    });

    // Save task button
    document.getElementById('saveTaskBtn').addEventListener('click', saveTask);

    // Complete task button
    document.getElementById('confirmCompleteBtn').addEventListener('click', completeTask);

    // Assign goal button
    document.getElementById('confirmAssignGoalBtn').addEventListener('click', assignGoal);

    // Predict time button
    document.getElementById('predictBtn').addEventListener('click', predictTime);

    // Clear prediction when category or duration changes
    document.getElementById('taskCategory').addEventListener('change', clearPrediction);
    document.getElementById('taskDuration').addEventListener('input', clearPrediction);
});

function updateColumnCount(status) {
    const col = document.getElementById(`column-${status}`);
    const counter = document.getElementById(`count-${status}`);
    if (col && counter) {
        const count = col.querySelectorAll('.task-card').length;
        counter.textContent = count;
    }
}

function updateEmptyPlaceholders(status) {
    const col = document.getElementById(`column-${status}`);
    if (!col) return;
    const cards = col.querySelectorAll('.task-card');
    let placeholder = col.querySelector('.empty-placeholder');

    if (cards.length === 0) {
        if (!placeholder) {
            placeholder = document.createElement('div');
            placeholder.className = 'text-muted text-center small py-3 empty-placeholder';
            placeholder.innerHTML = '<i class="bi bi-inbox"></i><br>Нет задач';
            col.appendChild(placeholder);
        }
    } else {
        if (placeholder) placeholder.remove();
    }
}

function openCreateModal(status) {
    // Reset form
    document.getElementById('taskId').value = '';
    document.getElementById('taskInitialStatus').value = status;
    document.getElementById('taskTitle').value = '';
    document.getElementById('taskDescription').value = '';
    document.getElementById('taskCategory').value = 'other';
    document.getElementById('taskPriority').value = 'medium';
    document.getElementById('taskDeadline').value = '';
    document.getElementById('taskDuration').value = '';
    document.getElementById('taskStatus').value = status;
    document.getElementById('taskModalTitle').innerHTML = '<i class="bi bi-plus-circle me-2"></i>Новая задача';
    clearPrediction();
    taskModal.show();
}

async function openEditModal(taskId) {
    const data = await apiGet(`/api/tasks/${taskId}/`);
    if (!data.id) {
        showAlert('Ошибка загрузки задачи', 'danger');
        return;
    }

    document.getElementById('taskId').value = data.id;
    document.getElementById('taskTitle').value = data.title;
    document.getElementById('taskDescription').value = data.description || '';
    document.getElementById('taskCategory').value = data.category;
    document.getElementById('taskPriority').value = data.priority;
    document.getElementById('taskStatus').value = data.status;
    document.getElementById('taskDuration').value = data.estimated_duration || '';

    if (data.deadline) {
        // Convert to local datetime-local format
        const dt = new Date(data.deadline);
        const local = new Date(dt.getTime() - dt.getTimezoneOffset() * 60000);
        document.getElementById('taskDeadline').value = local.toISOString().slice(0, 16);
    } else {
        document.getElementById('taskDeadline').value = '';
    }

    document.getElementById('taskModalTitle').innerHTML = '<i class="bi bi-pencil me-2"></i>Редактировать задачу';
    clearPrediction();
    taskModal.show();
}

async function saveTask() {
    const taskId = document.getElementById('taskId').value;
    const title = document.getElementById('taskTitle').value.trim();

    if (!title) {
        document.getElementById('taskTitle').classList.add('is-invalid');
        return;
    }
    document.getElementById('taskTitle').classList.remove('is-invalid');

    const payload = {
        title: title,
        description: document.getElementById('taskDescription').value,
        category: document.getElementById('taskCategory').value,
        priority: document.getElementById('taskPriority').value,
        status: document.getElementById('taskStatus').value,
        deadline: document.getElementById('taskDeadline').value || null,
        estimated_duration: document.getElementById('taskDuration').value || null,
    };

    const saveBtn = document.getElementById('saveTaskBtn');
    saveBtn.disabled = true;
    saveBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Сохранение...';

    let result;
    if (taskId) {
        result = await apiPost(`/api/tasks/${taskId}/update/`, payload);
    } else {
        result = await apiPost('/api/tasks/create/', payload);
    }

    saveBtn.disabled = false;
    saveBtn.innerHTML = '<i class="bi bi-save me-1"></i>Сохранить';

    if (result.success) {
        taskModal.hide();

        if (taskId) {
            // Replace existing card
            const oldCard = document.querySelector(`[data-task-id="${taskId}"]`);
            if (oldCard) {
                const tmp = document.createElement('div');
                tmp.innerHTML = result.task_html;
                const newCard = tmp.firstElementChild;
                oldCard.replaceWith(newCard);
            }
        } else {
            // Insert new card into target column
            const targetStatus = payload.status;
            const col = document.getElementById(`column-${targetStatus}`);
            if (col) {
                const tmp = document.createElement('div');
                tmp.innerHTML = result.task_html;
                const newCard = tmp.firstElementChild;
                col.insertBefore(newCard, col.firstChild);
                updateColumnCount(targetStatus);
                updateEmptyPlaceholders(targetStatus);
            }
        }
    } else {
        const errors = result.errors || {};
        const msg = Object.values(errors).flat().join(', ') || result.error || 'Ошибка сохранения';
        showAlert(msg, 'danger');
    }
}

async function deleteTask(taskId) {
    if (!confirm('Удалить задачу? Это действие нельзя отменить.')) return;

    const result = await apiPost(`/api/tasks/${taskId}/delete/`, {});
    if (result.success) {
        const card = document.querySelector(`[data-task-id="${taskId}"]`);
        if (card) {
            const status = card.dataset.status;
            card.remove();
            updateColumnCount(status);
            updateEmptyPlaceholders(status);
        }
    } else {
        showAlert('Ошибка удаления задачи', 'danger');
    }
}

function openCompleteModal(taskId) {
    document.getElementById('completeTaskId').value = taskId;
    document.getElementById('actualDuration').value = '';
    completeModal.show();
}

async function completeTask() {
    const taskId = document.getElementById('completeTaskId').value;
    const actualDuration = document.getElementById('actualDuration').value;

    const btn = document.getElementById('confirmCompleteBtn');
    btn.disabled = true;

    const result = await apiPost('/api/tasks/complete/', {
        task_id: parseInt(taskId),
        actual_duration: actualDuration ? parseInt(actualDuration) : null,
    });

    btn.disabled = false;

    if (result.success) {
        completeModal.hide();

        // Move card to done column
        const card = document.querySelector(`[data-task-id="${taskId}"]`);
        if (card) {
            const oldStatus = card.dataset.status;
            card.dataset.status = 'done';

            const doneCol = document.getElementById('column-done');
            if (doneCol) {
                doneCol.insertBefore(card, doneCol.firstChild);
            }

            updateColumnCount(oldStatus);
            updateColumnCount('done');
            updateEmptyPlaceholders(oldStatus);
            updateEmptyPlaceholders('done');
        }
        showAlert('Задача выполнена!', 'success');
    } else {
        showAlert('Ошибка завершения задачи', 'danger');
    }
}

function openAssignGoalModal(taskId) {
    document.getElementById('assignTaskId').value = taskId;
    document.getElementById('goalSelect').value = '';
    document.getElementById('newGoalTitle').value = '';
    assignGoalModal.show();
}

async function assignGoal() {
    const taskId = document.getElementById('assignTaskId').value;
    const goalId = document.getElementById('goalSelect').value;
    const newGoalTitle = document.getElementById('newGoalTitle').value.trim();

    if (!goalId && !newGoalTitle) {
        showAlert('Выберите цель или введите название новой', 'warning');
        return;
    }

    const payload = { task_id: parseInt(taskId) };
    if (goalId) {
        payload.goal_id = parseInt(goalId);
    } else {
        payload.goal_title = newGoalTitle;
    }

    const result = await apiPost('/api/tasks/assign-goal/', payload);

    if (result.success) {
        assignGoalModal.hide();
        showAlert(`Задача привязана к цели "${result.goal_title}"`, 'success');

        // Update card to show goal badge
        const card = document.querySelector(`[data-task-id="${taskId}"]`);
        if (card) {
            let goalBadgeContainer = card.querySelector('.goal-badge-container');
            if (!goalBadgeContainer) {
                const flexDiv = card.querySelector('.d-flex.flex-wrap');
                if (flexDiv) {
                    goalBadgeContainer = document.createElement('div');
                    goalBadgeContainer.className = 'mt-1 goal-badge-container';
                    flexDiv.parentElement.insertBefore(goalBadgeContainer, flexDiv.nextSibling);
                }
            }
            if (goalBadgeContainer) {
                goalBadgeContainer.innerHTML = `
                    <span class="badge bg-info text-dark small">
                        <i class="bi bi-trophy"></i> ${escapeHtml(result.goal_title)}
                    </span>
                `;
            }
        }

        // Add to select if it's a new goal
        if (newGoalTitle && result.goal_id) {
            const select = document.getElementById('goalSelect');
            const existing = select.querySelector(`option[value="${result.goal_id}"]`);
            if (!existing) {
                const option = document.createElement('option');
                option.value = result.goal_id;
                option.textContent = result.goal_title;
                select.appendChild(option);
            }
        }
    } else {
        showAlert(result.error || 'Ошибка привязки к цели', 'danger');
    }
}

async function startTask(taskId) {
    const result = await apiPost('/api/tasks/status/', {
        task_id: parseInt(taskId),
        status: 'in_progress',
    });

    if (result.success) {
        const card = document.querySelector(`[data-task-id="${taskId}"]`);
        if (card) {
            const oldStatus = card.dataset.status;
            card.dataset.status = 'in_progress';

            const inProgressCol = document.getElementById('column-in_progress');
            if (inProgressCol) {
                inProgressCol.insertBefore(card, inProgressCol.firstChild);
            }

            updateColumnCount(oldStatus);
            updateColumnCount('in_progress');
            updateEmptyPlaceholders(oldStatus);
            updateEmptyPlaceholders('in_progress');
        }
    } else {
        showAlert('Ошибка изменения статуса', 'danger');
    }
}

async function rescheduleTask(taskId) {
    const result = await apiPost('/api/tasks/status/', {
        task_id: parseInt(taskId),
        status: 'planned',
    });

    if (result.success) {
        const card = document.querySelector(`[data-task-id="${taskId}"]`);
        if (card) {
            const oldStatus = card.dataset.status;
            if (oldStatus !== 'planned') {
                card.dataset.status = 'planned';
                const plannedCol = document.getElementById('column-planned');
                if (plannedCol) {
                    plannedCol.insertBefore(card, plannedCol.firstChild);
                }
                updateColumnCount(oldStatus);
                updateColumnCount('planned');
                updateEmptyPlaceholders(oldStatus);
                updateEmptyPlaceholders('planned');
            }
        }
        if (result.scheduled_start) {
            showAlert('Задача перепланирована', 'info');
        } else {
            showAlert('Задача перепланирована (нет доступных слотов)', 'warning');
        }
    } else {
        showAlert('Ошибка перепланирования', 'danger');
    }
}

async function predictTime() {
    const category = document.getElementById('taskCategory').value;
    const duration = document.getElementById('taskDuration').value;

    if (!duration || parseInt(duration) < 1) {
        showAlert('Введите оценку времени для предсказания', 'warning');
        return;
    }

    const btn = document.getElementById('predictBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>';

    const result = await apiPost('/api/tasks/predict-time/', {
        category: category,
        estimated_duration: parseInt(duration),
    });

    btn.disabled = false;
    btn.innerHTML = '<i class="bi bi-robot"></i>';

    const resultEl = document.getElementById('predictionResult');

    if (result.success) {
        resultEl.classList.remove('d-none');
        if (result.has_enough_data) {
            resultEl.innerHTML = `
                <i class="bi bi-robot me-1"></i>
                Предсказание: <strong>${result.predicted_duration} мин</strong>
                (коэф. ${result.factor}) — ${result.message}
            `;
        } else {
            resultEl.innerHTML = `<i class="bi bi-info-circle me-1"></i>${result.message}`;
        }
    } else {
        resultEl.classList.remove('d-none');
        resultEl.innerHTML = `<span class="text-danger">${result.error || 'Ошибка предсказания'}</span>`;
    }
}

function clearPrediction() {
    const el = document.getElementById('predictionResult');
    if (el) {
        el.classList.add('d-none');
        el.innerHTML = '';
    }
}

function updateCardSchedule(card, scheduledStart, scheduledEnd) {
    let scheduleEl = card.querySelector('.scheduled-info');
    if (!scheduleEl) {
        scheduleEl = document.createElement('div');
        scheduleEl.className = 'mt-1 text-muted small scheduled-info';
        const cardBody = card.querySelector('.card-body');
        if (cardBody) cardBody.appendChild(scheduleEl);
    }
    if (scheduledStart) {
        const dt = new Date(scheduledStart);
        scheduleEl.innerHTML = `<i class="bi bi-calendar-check"></i> ${dt.toLocaleDateString('ru-RU')} ${dt.toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'})}`;
    }
}

function addOverdueRiskBadge(card) {
    if (!card.querySelector('.overdue-risk-badge')) {
        const badge = document.createElement('div');
        badge.className = 'text-danger small mb-1 overdue-risk-badge';
        badge.innerHTML = '<i class="bi bi-exclamation-triangle-fill"></i> Риск срыва';
        const title = card.querySelector('.task-title');
        if (title) title.insertAdjacentElement('afterend', badge);
    }
}

function removeOverdueRiskBadge(card) {
    const badge = card.querySelector('.overdue-risk-badge');
    if (badge) badge.remove();
}

function showAlert(message, type = 'info') {
    const container = document.querySelector('.container-fluid');
    if (!container) return;

    const alert = document.createElement('div');
    alert.className = `alert alert-${type} alert-dismissible fade show position-fixed top-0 start-50 translate-middle-x mt-3`;
    alert.style.zIndex = '9999';
    alert.style.minWidth = '300px';
    alert.innerHTML = `
        ${escapeHtml(message)}
        <button type="button" class="btn-close" data-bs-dismiss="alert"></button>
    `;
    document.body.appendChild(alert);
    setTimeout(() => {
        if (alert.parentNode) {
            alert.classList.remove('show');
            setTimeout(() => alert.remove(), 300);
        }
    }, 3000);
}

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.appendChild(document.createTextNode(text));
    return div.innerHTML;
}

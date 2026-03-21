/**
 * Goals panel management for TaskPlanner
 */

document.addEventListener('DOMContentLoaded', () => {
    const goalsOffcanvas = document.getElementById('goalsOffcanvas');
    if (!goalsOffcanvas) return;

    // Load goals when offcanvas opens
    goalsOffcanvas.addEventListener('show.bs.offcanvas', loadGoals);

    // Create goal form toggle
    const createGoalBtn = document.getElementById('createGoalBtn');
    const createGoalForm = document.getElementById('createGoalForm');
    const cancelGoalBtn = document.getElementById('cancelGoalBtn');
    const saveGoalBtn = document.getElementById('saveGoalBtn');

    if (createGoalBtn) {
        createGoalBtn.addEventListener('click', () => {
            createGoalForm.classList.toggle('d-none');
            if (!createGoalForm.classList.contains('d-none')) {
                document.getElementById('goalTitle').focus();
            }
        });
    }

    if (cancelGoalBtn) {
        cancelGoalBtn.addEventListener('click', () => {
            createGoalForm.classList.add('d-none');
            document.getElementById('goalTitle').value = '';
            document.getElementById('goalDescription').value = '';
        });
    }

    if (saveGoalBtn) {
        saveGoalBtn.addEventListener('click', saveGoal);
    }

    // Recommend button
    const recommendBtn = document.getElementById('recommendBtn');
    if (recommendBtn) {
        recommendBtn.addEventListener('click', getRecommendation);
    }
});

async function loadGoals() {
    const goalsList = document.getElementById('goalsList');
    if (!goalsList) return;

    goalsList.innerHTML = '<div class="text-center text-muted py-3"><div class="spinner-border spinner-border-sm"></div><span class="ms-2">Загрузка...</span></div>';

    const data = await apiGet('/api/goals/');
    if (!data.success) {
        goalsList.innerHTML = '<div class="text-danger small p-2">Ошибка загрузки целей</div>';
        return;
    }

    renderGoals(data.goals, goalsList);
}

function renderGoals(goals, container) {
    if (!goals || goals.length === 0) {
        container.innerHTML = `
            <div class="text-center text-muted py-3">
                <i class="bi bi-trophy fs-3"></i>
                <p class="mt-2 mb-0 small">Нет целей</p>
                <small>Создайте первую цель для организации задач</small>
            </div>
        `;
        return;
    }

    container.innerHTML = goals.map(goal => `
        <div class="card mb-2 ${goal.is_achieved ? 'border-success' : 'border-secondary'}" id="goal-card-${goal.id}">
            <div class="card-body p-2">
                <div class="d-flex justify-content-between align-items-start mb-1">
                    <div class="fw-semibold small">
                        ${goal.is_achieved ? '<i class="bi bi-trophy-fill text-warning me-1"></i>' : ''}
                        ${escapeHtml(goal.title)}
                    </div>
                    <button class="btn btn-sm btn-link text-danger p-0" onclick="deleteGoal(${goal.id})" title="Удалить цель">
                        <i class="bi bi-x-lg"></i>
                    </button>
                </div>
                ${goal.description ? `<div class="text-muted small mb-1">${escapeHtml(goal.description)}</div>` : ''}
                <div class="d-flex justify-content-between align-items-center mb-1">
                    <span class="small text-muted">${goal.completed_tasks}/${goal.total_tasks} задач</span>
                    <span class="badge ${goal.is_achieved ? 'bg-success' : 'bg-secondary'}">${goal.progress_percent}%</span>
                </div>
                <div class="progress" style="height: 6px;">
                    <div class="progress-bar ${goal.is_achieved ? 'bg-success' : 'bg-primary'}"
                         style="width: ${goal.progress_percent}%"></div>
                </div>
                ${goal.is_achieved ? '<div class="text-success small mt-1"><i class="bi bi-check-circle-fill me-1"></i>Цель достигнута!</div>' : ''}
            </div>
        </div>
    `).join('');
}

async function saveGoal() {
    const title = document.getElementById('goalTitle').value.trim();
    const description = document.getElementById('goalDescription').value.trim();

    if (!title) {
        document.getElementById('goalTitle').classList.add('is-invalid');
        return;
    }
    document.getElementById('goalTitle').classList.remove('is-invalid');

    const result = await apiPost('/api/goals/create/', { title, description });
    if (result.success) {
        document.getElementById('goalTitle').value = '';
        document.getElementById('goalDescription').value = '';
        document.getElementById('createGoalForm').classList.add('d-none');
        loadGoals();

        // Also update the assign goal modal select if it exists
        const goalSelect = document.getElementById('goalSelect');
        if (goalSelect) {
            const option = document.createElement('option');
            option.value = result.goal.id;
            option.textContent = result.goal.title;
            goalSelect.appendChild(option);
        }
    } else {
        alert('Ошибка создания цели: ' + (result.error || 'Неизвестная ошибка'));
    }
}

async function deleteGoal(id) {
    if (!confirm('Удалить эту цель? Задачи останутся, но будут откреплены.')) return;
    const result = await apiPost(`/api/goals/${id}/delete/`, {});
    if (result.success) {
        const card = document.getElementById(`goal-card-${id}`);
        if (card) card.remove();

        // Remove from assign modal select too
        const option = document.querySelector(`#goalSelect option[value="${id}"]`);
        if (option) option.remove();

        const goalsList = document.getElementById('goalsList');
        if (goalsList && goalsList.querySelectorAll('.card').length === 0) {
            renderGoals([], goalsList);
        }
    }
}

async function getRecommendation() {
    const btn = document.getElementById('recommendBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Думаю...';

    const data = await apiGet('/api/tasks/recommend/');

    btn.disabled = false;
    btn.innerHTML = '<i class="bi bi-lightbulb me-1"></i>Что делать сейчас?';

    const toastBody = document.getElementById('recommendToastBody');
    const toastEl = document.getElementById('recommendToast');

    if (!toastBody || !toastEl) return;

    if (data.task_id) {
        toastBody.innerHTML = `
            <div class="fw-semibold mb-1">${escapeHtml(data.title)}</div>
            <div class="text-muted small">${escapeHtml(data.reason)}</div>
            <div class="mt-2">
                <a href="/" class="btn btn-sm btn-warning">Перейти к доске</a>
            </div>
        `;
    } else {
        toastBody.innerHTML = `
            <div class="text-success"><i class="bi bi-check-circle me-1"></i>${escapeHtml(data.message || 'Все задачи выполнены!')}</div>
        `;
    }

    const toast = new bootstrap.Toast(toastEl, { delay: 8000 });
    toast.show();
}

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.appendChild(document.createTextNode(text));
    return div.innerHTML;
}

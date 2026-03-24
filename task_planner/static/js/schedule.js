/**
 * Schedule page functionality for TaskPlanner
 */

let currentWeekOffset = typeof SERVER_WEEK_OFFSET !== 'undefined' ? SERVER_WEEK_OFFSET : 0;
let scheduleTasksData = [];
let draggingTaskId = null;

document.addEventListener('DOMContentLoaded', () => {
    const dataEl = document.getElementById('scheduleData');
    if (dataEl) {
        try {
            scheduleTasksData = JSON.parse(dataEl.textContent);
        } catch(e) {
            scheduleTasksData = [];
        }
    }

    renderAll();

    document.getElementById('prevWeekBtn')?.addEventListener('click', () => {
        currentWeekOffset--;
        fetchWeek();
    });
    document.getElementById('nextWeekBtn')?.addEventListener('click', () => {
        currentWeekOffset++;
        fetchWeek();
    });
});

async function fetchWeek() {
    try {
        const resp = await fetch(`/schedule/?week=${currentWeekOffset}`, {
            headers: { 'Accept': 'application/json', 'X-CSRFToken': getCsrfToken() }
        });
        const data = await resp.json();
        if (data.success) {
            scheduleTasksData = data.tasks;
            renderAll();
        }
    } catch(e) {
        console.error('Failed to fetch week data', e);
    }
}

function getWeekDays() {
    const today = new Date(SERVER_TODAY);
    const day = today.getDay();
    const diff = today.getDate() - day + (day === 0 ? -6 : 1);
    const monday = new Date(today);
    monday.setDate(diff + currentWeekOffset * 7);
    monday.setHours(0, 0, 0, 0);

    const days = [];
    for (let i = 0; i < 7; i++) {
        const d = new Date(monday);
        d.setDate(monday.getDate() + i);
        days.push(d);
    }
    return days;
}

function renderAll() {
    const days = getWeekDays();
    updateWeekLabel(days);
    renderGrid(days);
    renderUnscheduled();
}

function updateWeekLabel(days) {
    const label = document.getElementById('weekLabel');
    if (!label) return;
    const first = days[0];
    const last = days[6];
    const fmt = (d) => d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
    label.textContent = `${fmt(first)} — ${fmt(last)}`;
}

function renderGrid(days) {
    const grid = document.getElementById('scheduleGrid');
    if (!grid) return;

    const now = new Date();
    const todayStr = new Date(SERVER_TODAY).toDateString();

    const hours = [];
    for (let h = 7; h < 24; h++) hours.push(h);

    let html = '<div class="table-responsive"><table class="table table-bordered table-dark table-sm mb-0" style="min-width:700px">';

    // Header
    html += '<thead><tr><th style="width:55px" class="text-center text-muted small align-middle">Время</th>';
    days.forEach(day => {
        const isToday = day.toDateString() === todayStr;
        const dayName = day.toLocaleDateString('ru-RU', { weekday: 'short' });
        const dayDate = day.toLocaleDateString('ru-RU', { day: 'numeric', month: 'numeric' });
        html += `<th class="text-center small ${isToday ? 'bg-primary bg-opacity-25' : ''}">
            <div>${dayName}</div><div class="text-muted" style="font-size:0.75em">${dayDate}</div>
        </th>`;
    });
    html += '</tr></thead><tbody>';

    hours.forEach(hour => {
        html += '<tr style="height:52px">';
        html += `<td class="text-center text-muted small align-middle p-0" style="font-size:0.8em">${hour}:00</td>`;

        days.forEach(day => {
            const cellDt = new Date(day);
            cellDt.setHours(hour, 0, 0, 0);
            const isPast = cellDt < now;
            const isToday = day.toDateString() === todayStr;
            const dateStr = day.toISOString().slice(0, 10);

            const cellTasks = scheduleTasksData.filter(t => {
                if (!t.scheduled_start) return false;
                const ts = new Date(t.scheduled_start);
                return ts.toISOString().slice(0, 10) === dateStr && ts.getHours() === hour;
            });

            let cellClass = 'p-1 position-relative align-top';
            if (isPast) cellClass += ' bg-dark';
            else if (isToday) cellClass += ' bg-primary bg-opacity-10';

            const dropAttrs = isPast ? '' :
                `ondragover="event.preventDefault();this.classList.add('border-primary')"
                 ondragleave="this.classList.remove('border-primary')"
                 ondrop="dropTask(event,'${dateStr}',${hour});this.classList.remove('border-primary')"`;

            html += `<td class="${cellClass}" ${dropAttrs} data-date="${dateStr}" data-hour="${hour}">`;

            if (isPast) {
                html += `<div style="position:absolute;inset:0;background:rgba(0,0,0,0.3);pointer-events:none;"></div>`;
            }

            cellTasks.forEach(task => {
                const shortTitle = task.title.length > 22 ? task.title.substring(0, 22) + '…' : task.title;
                html += `<div class="badge bg-${task.priority_color} w-100 mb-1 text-start"
                              draggable="true"
                              ondragstart="dragStart(event,${task.id})"
                              style="font-size:0.7em;white-space:normal;cursor:grab;line-height:1.2"
                              title="${escapeAttr(task.title)}">
                    ${escapeHtml(shortTitle)}
                </div>`;
            });

            html += '</td>';
        });

        html += '</tr>';
    });

    html += '</tbody></table></div>';
    grid.innerHTML = html;
}

function renderUnscheduled() {
    const container = document.getElementById('unscheduledList');
    if (!container) return;

    const unscheduled = scheduleTasksData.filter(t => !t.scheduled_start);

    if (unscheduled.length === 0) {
        container.innerHTML = '<div class="text-muted small text-center py-2"><i class="bi bi-check-circle me-1"></i>Все распределены</div>';
        return;
    }

    container.innerHTML = unscheduled.map(t => {
        const shortTitle = t.title.length > 28 ? t.title.substring(0, 28) + '…' : t.title;
        return `<div class="badge bg-${t.priority_color} w-100 mb-1 p-2 text-start"
                     draggable="true"
                     ondragstart="dragStart(event,${t.id})"
                     style="font-size:0.75em;white-space:normal;cursor:grab;line-height:1.3"
                     title="${escapeAttr(t.title)}">
            ${escapeHtml(shortTitle)}
        </div>`;
    }).join('');
}

function dragStart(event, taskId) {
    draggingTaskId = taskId;
    event.dataTransfer.setData('text/plain', String(taskId));
    event.dataTransfer.effectAllowed = 'move';
}

async function dropTask(event, dateStr, hour) {
    event.preventDefault();
    const taskId = draggingTaskId || event.dataTransfer.getData('text/plain');
    draggingTaskId = null;
    if (!taskId) return;

    const scheduledStart = `${dateStr}T${String(hour).padStart(2, '0')}:00:00`;

    const result = await apiPost(`/api/tasks/${taskId}/reschedule/`, {
        scheduled_start: scheduledStart,
    });

    if (result.success) {
        const task = scheduleTasksData.find(t => t.id == taskId);
        if (task) {
            task.scheduled_start = result.scheduled_start || scheduledStart;
            task.scheduled_end = result.scheduled_end || null;
        }
        renderGrid(getWeekDays());
        renderUnscheduled();
    } else {
        showScheduleAlert(result.error || 'Не удалось перепланировать', 'danger');
    }
}

function showScheduleAlert(message, type) {
    const alert = document.createElement('div');
    alert.className = `alert alert-${type} alert-dismissible fade show position-fixed top-0 start-50 translate-middle-x mt-3`;
    alert.style.zIndex = '9999';
    alert.style.minWidth = '300px';
    alert.innerHTML = `${escapeHtml(message)}<button type="button" class="btn-close" data-bs-dismiss="alert"></button>`;
    document.body.appendChild(alert);
    setTimeout(() => {
        alert.classList.remove('show');
        setTimeout(() => alert.remove(), 300);
    }, 3000);
}

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.appendChild(document.createTextNode(text));
    return div.innerHTML;
}

function escapeAttr(text) {
    if (!text) return '';
    return text.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function getCsrfToken() {
    const name = 'csrftoken';
    const cookies = document.cookie.split(';');
    for (let c of cookies) {
        const [k, v] = c.trim().split('=');
        if (k === name) return decodeURIComponent(v);
    }
    return '';
}

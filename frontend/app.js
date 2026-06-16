const API_BASE = "http://localhost:4101/api";

const stateLabel = {
  available: "可预约",
  occupied: "已占用",
  maintenance: "维护中",
  pending: "待审批",
  approved: "已通过",
  rejected: "已驳回",
  cancelled: "已取消",
  reschedule_proposed: "待确认改期",
  reported: "已报修",
  processing: "处理中",
  done: "已完成",
  normal: "普通",
  important: "重要",
  urgent: "紧急"
};

const actionLabel = {
  created: "提交预约",
  approved: "审批通过",
  rejected: "审批驳回",
  cancelled: "预约取消",
  reschedule_proposed: "建议改期",
  reschedule_accepted: "接受改期",
  reschedule_rejected: "拒绝改期",
  date_updated: "修改日期",
  status_change: "状态变更"
};

let berths = [];
let toastTimer = null;
let currentRescheduleId = null;
let currentRejectId = null;
let currentEditId = null;

function $(selector) {
  return document.querySelector(selector);
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2800);
}

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || "请求失败");
  }
  return data;
}

function tag(status) {
  return `<span class="tag ${status}">${stateLabel[status] || status}</span>`;
}

function renderSummary(summary) {
  $("#berthTotal").textContent = summary.berthTotal;
  $("#available").textContent = summary.available;
  $("#pendingReservations").textContent = summary.pendingReservations;
  $("#rescheduleProposed").textContent = summary.rescheduleProposed || 0;
  $("#activeMaintenance").textContent = summary.activeMaintenance;
}

function renderBerths(items) {
  berths = items;
  $("#berthHint").textContent = `${items.length} 个泊位`;
  $("#berthGrid").innerHTML = items
    .map(
      (item) => `
        <article class="berth-card">
          <header>
            <h3>${item.name}</h3>
            ${tag(item.status)}
          </header>
          <p>${item.zone} / 限长 ${item.lengthLimit}m / 水深 ${item.depth}m</p>
          <p>岸电：${item.power}，${item.water ? "供水可用" : "无供水"}</p>
          <p>${item.remark || ""}</p>
        </article>
      `
    )
    .join("");

  const options = items
    .map((item) => `<option value="${item.id}">${item.name}（${stateLabel[item.status]}）</option>`)
    .join("");
  document.querySelectorAll('select[name="berthId"]').forEach((select) => {
    const current = select.value;
    select.innerHTML = options;
    if (current) {
      select.value = current;
    }
  });
}

function buildRescheduleHtml(item) {
  if (item.status !== "reschedule_proposed" || !item.rescheduleProposal) {
    return "";
  }
  const p = item.rescheduleProposal;
  return `
    <div class="reschedule-info">
      <p><span class="label">建议到港：</span>${p.suggestedStartDate}</p>
      <p><span class="label">建议离港：</span>${p.suggestedEndDate}</p>
      <p><span class="label">建议人：</span>${p.proposedBy}</p>
      <p><span class="label">改期说明：</span>${p.reason || "未说明"}</p>
    </div>
  `;
}

function buildActionsHtml(item) {
  if (item.status === "pending") {
    return `
      <button class="small-action" data-reservation="${item.id}" data-status="approved">通过</button>
      <button class="small-action secondary" data-reservation="${item.id}" data-status="rejected">驳回</button>
      <button class="small-action" data-reservation="${item.id}" data-action="reschedule" style="background:#6b4c9a">建议改期</button>
      <button class="small-action" data-reservation="${item.id}" data-action="edit" style="background:#245c9f">编辑日期</button>
      <button class="small-action danger" data-reservation="${item.id}" data-status="cancelled">取消</button>
    `;
  }
  if (item.status === "reschedule_proposed") {
    return `
      <button class="small-action" data-reservation="${item.id}" data-status="reschedule_accepted">接受改期</button>
      <button class="small-action danger" data-reservation="${item.id}" data-status="reschedule_rejected">拒绝改期</button>
    `;
  }
  if (item.status === "approved") {
    return `
      <button class="small-action danger" data-reservation="${item.id}" data-status="cancelled">取消</button>
    `;
  }
  return "";
}

function renderReservations(items) {
  $("#reservationList").innerHTML =
    items
      .map(
        (item) => `
          <article class="record">
            <header>
              <strong>${item.vesselName} / ${item.berthName}</strong>
              ${tag(item.status)}
            </header>
            <p>${item.vesselType}，${item.ownerName} ${item.phone}</p>
            <p>${item.startDate} 至 ${item.endDate}；${item.serviceNeeds || "无额外服务需求"}</p>
            ${buildRescheduleHtml(item)}
            <div class="actions">
              ${buildActionsHtml(item)}
              <button class="small-action secondary" data-reservation="${item.id}" data-action="timeline">时间线</button>
            </div>
          </article>
        `
      )
      .join("") || '<p class="empty">暂无预约记录</p>';
}

function renderMaintenance(items) {
  $("#maintenanceList").innerHTML =
    items
      .map(
        (item) => `
          <article class="record">
            <header>
              <strong>${item.title} / ${item.berthName}</strong>
              ${tag(item.status)}
            </header>
            <p>${tag(item.level)} ${item.reporter} 上报，处理人：${item.handler || "未指定"}</p>
            <p>${item.description}</p>
            <div class="actions">
              <button class="small-action" data-maintenance="${item.id}" data-status="processing">处理中</button>
              <button class="small-action secondary" data-maintenance="${item.id}" data-status="done">完成</button>
            </div>
          </article>
        `
      )
      .join("") || '<p class="empty">暂无维护工单</p>';
}

async function loadData() {
  const [summary, berthItems, reservations, maintenance] = await Promise.all([
    request("/summary"),
    request("/berths"),
    request("/reservations"),
    request("/maintenance")
  ]);
  renderSummary(summary);
  renderBerths(berthItems);
  renderReservations(reservations);
  renderMaintenance(maintenance);
}

function formDataToObject(form) {
  return Object.fromEntries(new FormData(form).entries());
}

async function submitReservation(event) {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    await request("/reservations", {
      method: "POST",
      body: JSON.stringify(formDataToObject(form))
    });
    form.reset();
    await loadData();
    showToast("预约已提交");
  } catch (error) {
    showToast(error.message);
  }
}

async function submitMaintenance(event) {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    await request("/maintenance", {
      method: "POST",
      body: JSON.stringify(formDataToObject(form))
    });
    form.reset();
    await loadData();
    showToast("维护单已提交");
  } catch (error) {
    showToast(error.message);
  }
}

function openRescheduleModal(reservationId) {
  currentRescheduleId = reservationId;
  const info = $("#rescheduleModalInfo");
  info.textContent = `预约编号：${reservationId}`;
  $("#suggestedStartDate").value = "";
  $("#suggestedEndDate").value = "";
  $("#proposedBy").value = "";
  $("#rescheduleReason").value = "";
  $("#rescheduleModal").style.display = "flex";
}

function closeRescheduleModal() {
  currentRescheduleId = null;
  $("#rescheduleModal").style.display = "none";
}

async function submitReschedule() {
  const suggestedStartDate = $("#suggestedStartDate").value;
  const suggestedEndDate = $("#suggestedEndDate").value;
  if (!suggestedStartDate || !suggestedEndDate) {
    showToast("请填写建议日期");
    return;
  }
  try {
    await request(`/reservations/${encodeURIComponent(currentRescheduleId)}`, {
      method: "PATCH",
      body: JSON.stringify({
        status: "reschedule_proposed",
        suggestedStartDate,
        suggestedEndDate,
        proposedBy: $("#proposedBy").value || "审批员",
        reason: $("#rescheduleReason").value
      })
    });
    closeRescheduleModal();
    await loadData();
    showToast("改期建议已提交");
  } catch (error) {
    showToast(error.message);
  }
}

function openRejectModal(reservationId) {
  currentRejectId = reservationId;
  $("#rejectOperator").value = "";
  $("#rejectReason").value = "";
  $("#rejectRescheduleModal").style.display = "flex";
}

function closeRejectModal() {
  currentRejectId = null;
  $("#rejectRescheduleModal").style.display = "none";
}

async function submitRejectReschedule() {
  try {
    await request(`/reservations/${encodeURIComponent(currentRejectId)}`, {
      method: "PATCH",
      body: JSON.stringify({
        status: "reschedule_rejected",
        operator: $("#rejectOperator").value || "船主",
        rejectReason: $("#rejectReason").value
      })
    });
    closeRejectModal();
    await loadData();
    showToast("已拒绝改期建议，预约退回待审批可编辑状态");
  } catch (error) {
    showToast(error.message);
  }
}

function openEditModal(reservationId) {
  currentEditId = reservationId;
  const reservation = document.querySelector(`[data-reservation="${reservationId}"]`).closest(".record");
  const dateText = reservation.querySelector("p:nth-of-type(2)").textContent;
  const match = dateText.match(/(\d{4}-\d{2}-\d{2})\s*至\s*(\d{4}-\d{2}-\d{2})/);
  if (match) {
    $("#editStartDate").value = match[1];
    $("#editEndDate").value = match[2];
  }
  $("#editOperator").value = "";
  $("#editModalInfo").textContent = `预约编号：${reservationId}`;
  $("#editModal").style.display = "flex";
}

function closeEditModal() {
  currentEditId = null;
  $("#editModal").style.display = "none";
}

async function submitEdit() {
  const startDate = $("#editStartDate").value;
  const endDate = $("#editEndDate").value;
  if (!startDate || !endDate) {
    showToast("请填写日期");
    return;
  }
  try {
    await request(`/reservations/${encodeURIComponent(currentEditId)}`, {
      method: "PATCH",
      body: JSON.stringify({
        startDate,
        endDate,
        operator: $("#editOperator").value || "船主"
      })
    });
    closeEditModal();
    await loadData();
    showToast("预约日期已更新");
  } catch (error) {
    showToast(error.message);
  }
}

function formatTimestamp(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleString("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
  } catch {
    return iso;
  }
}

async function openTimelineModal(reservationId) {
  try {
    const result = await request(`/reservations/${encodeURIComponent(reservationId)}/timeline`);
    $("#timelineModalInfo").textContent = `${result.vesselName}（${result.reservationId}）`;

    if (!result.timeline || result.timeline.length === 0) {
      $("#timelineContent").innerHTML = '<p class="empty">暂无时间线记录</p>';
    } else {
      $("#timelineContent").innerHTML = result.timeline
        .map((entry) => {
          const actionClass = `action-${entry.action}`;
          return `
            <div class="timeline-item ${actionClass}">
              <div class="tl-action">${actionLabel[entry.action] || entry.action}</div>
              <div class="tl-time">${formatTimestamp(entry.timestamp)}</div>
              <div class="tl-operator">操作人：${entry.operator}</div>
              ${entry.detail ? `<div class="tl-detail">${entry.detail}</div>` : ""}
              <div class="tl-status-change">
                ${tag(entry.fromStatus || "—")}
                <span class="tl-arrow">→</span>
                ${tag(entry.toStatus)}
              </div>
            </div>
          `;
        })
        .join("");
    }

    $("#timelineModal").style.display = "flex";
  } catch (error) {
    showToast(error.message);
  }
}

function closeTimelineModal() {
  $("#timelineModal").style.display = "none";
}

async function handleListAction(event) {
  const reservationId = event.target.dataset.reservation;
  const maintenanceId = event.target.dataset.maintenance;
  const status = event.target.dataset.status;
  const action = event.target.dataset.action;

  if (!status && !action) {
    return;
  }

  if (reservationId && action === "reschedule") {
    openRescheduleModal(reservationId);
    return;
  }

  if (reservationId && action === "timeline") {
    openTimelineModal(reservationId);
    return;
  }

  if (reservationId && action === "edit") {
    openEditModal(reservationId);
    return;
  }

  if (reservationId && status === "reschedule_rejected") {
    openRejectModal(reservationId);
    return;
  }

  try {
    if (reservationId) {
      const body = { status };
      if (status === "reschedule_accepted") {
        body.operator = "船主";
      }
      await request(`/reservations/${encodeURIComponent(reservationId)}`, {
        method: "PATCH",
        body: JSON.stringify(body)
      });
      const msgs = {
        approved: "预约已通过",
        rejected: "预约已驳回",
        cancelled: "预约已取消",
        reschedule_accepted: "已接受改期建议"
      };
      showToast(msgs[status] || "预约状态已更新");
    }
    if (maintenanceId) {
      await request(`/maintenance/${encodeURIComponent(maintenanceId)}`, {
        method: "PATCH",
        body: JSON.stringify({ status })
      });
      showToast("维护状态已更新");
    }
    await loadData();
  } catch (error) {
    showToast(error.message);
  }
}

function setDefaultDates() {
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const format = (date) => date.toISOString().slice(0, 10);
  document.querySelector('[name="startDate"]').value = format(today);
  document.querySelector('[name="endDate"]').value = format(tomorrow);
}

function setupModalListeners() {
  $("#rescheduleModalClose").addEventListener("click", closeRescheduleModal);
  $("#cancelReschedule").addEventListener("click", closeRescheduleModal);
  $("#submitReschedule").addEventListener("click", submitReschedule);

  $("#rejectModalClose").addEventListener("click", closeRejectModal);
  $("#cancelRejectReschedule").addEventListener("click", closeRejectModal);
  $("#submitRejectReschedule").addEventListener("click", submitRejectReschedule);

  $("#editModalClose").addEventListener("click", closeEditModal);
  $("#cancelEdit").addEventListener("click", closeEditModal);
  $("#submitEdit").addEventListener("click", submitEdit);

  $("#timelineModalClose").addEventListener("click", closeTimelineModal);
  $("#closeTimeline").addEventListener("click", closeTimelineModal);

  document.querySelectorAll(".modal-overlay").forEach((overlay) => {
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) {
        overlay.style.display = "none";
        currentRescheduleId = null;
        currentRejectId = null;
        currentEditId = null;
      }
    });
  });
}

document.addEventListener("DOMContentLoaded", async () => {
  $("#reservationForm").addEventListener("submit", submitReservation);
  $("#maintenanceForm").addEventListener("submit", submitMaintenance);
  $("#reservationList").addEventListener("click", handleListAction);
  $("#maintenanceList").addEventListener("click", handleListAction);
  $("#refreshBtn").addEventListener("click", () => loadData().then(() => showToast("数据已刷新")));
  setupModalListeners();
  setDefaultDates();

  try {
    await loadData();
  } catch (error) {
    showToast(`无法连接后端：${error.message}`);
  }
});

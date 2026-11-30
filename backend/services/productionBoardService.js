import { OrdersRepo, TasksRepo, CustomersRepo, EmployeesRepo } from '../google-sheet/models.js';

// Left to right: where an order sits on the shop floor. Cutting → Sablon →
// Jahit → Finishing is the real production flow (same order the task
// divisions are worked in); "masuk" and "pengiriman" bracket it.
export const BOARD_COLUMNS = [
  { key: 'masuk', label: 'Order masuk' },
  { key: 'Cutting', label: 'Cutting' },
  { key: 'Sablon', label: 'Sablon' },
  { key: 'Jahit', label: 'Jahit' },
  { key: 'Finishing', label: 'Finishing' },
  { key: 'pengiriman', label: 'Pengiriman' },
];

// Cards returned per column; `total` still counts every order so the UI can
// say how many more there are.
export const BOARD_COLUMN_LIMIT = 20;

const DIVISION_FLOW = ['Cutting', 'Sablon', 'Jahit', 'Finishing'];
const ACTIVE_TASK_STATUSES = new Set(['in_progress', 'pending_audit']);

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

// A board column is derived from existing data, nothing extra is stored:
// - 'Di Ambil Costumer' is finished and not shown;
// - 'Done' / 'Dikirim' (or every task completed) → Pengiriman;
// - 'On Progress' → the first division in the flow that has work in progress
//   (in_progress / pending_audit), else the first with an unfinished task;
// - anything else, or On Progress with no tasks yet → Order masuk.
export function columnFor(order, orderTasks) {
  if (order.status === 'Done' || order.status === 'Dikirim') return 'pengiriman';
  if (order.status !== 'On Progress' || orderTasks.length === 0) return 'masuk';

  const unfinished = orderTasks.filter((t) => t.status !== 'completed');
  if (unfinished.length === 0) return 'pengiriman';

  const pool = unfinished.some((t) => ACTIVE_TASK_STATUSES.has(t.status))
    ? unfinished.filter((t) => ACTIVE_TASK_STATUSES.has(t.status))
    : unfinished;
  const divisions = new Set(pool.map((t) => t.divisi));
  return DIVISION_FLOW.find((d) => divisions.has(d)) || 'masuk';
}

// Order.deadline is a free-form string; only a leading YYYY-MM-DD can be
// compared or sorted, anything else counts as "no deadline".
function isoDay(value) {
  const match = /^\d{4}-\d{2}-\d{2}/.exec(String(value || ''));
  return match ? match[0] : '';
}

function sum(tasks, key) {
  return tasks.reduce((total, t) => total + num(t[key]), 0);
}

// Pieces in the order: every division works the same pieces, so the largest
// per-division target is the order quantity (summing all divisions would
// count each piece once per step).
function orderQty(orderTasks) {
  const byDivision = new Map();
  for (const t of orderTasks) byDivision.set(t.divisi, (byDivision.get(t.divisi) || 0) + num(t.target_qty));
  return Math.max(0, ...byDivision.values());
}

function byDeadline(a, b) {
  if (!a.deadline && !b.deadline) return 0;
  if (!a.deadline) return 1;
  if (!b.deadline) return -1;
  return a.deadline < b.deadline ? -1 : a.deadline > b.deadline ? 1 : 0;
}

export function buildProductionBoard({ orders, tasks, customers, employees, today }) {
  const customerName = new Map(customers.map((c) => [String(c.id), c.name]));
  const employeeName = new Map(employees.map((e) => [String(e.id), e.name]));
  const tasksByOrder = new Map();
  for (const t of tasks) {
    const key = String(t.order_id);
    if (!tasksByOrder.has(key)) tasksByOrder.set(key, []);
    tasksByOrder.get(key).push(t);
  }

  const cards = new Map(BOARD_COLUMNS.map((c) => [c.key, []]));
  for (const order of orders) {
    if (order.status === 'Di Ambil Costumer') continue;
    const orderTasks = tasksByOrder.get(String(order.id)) || [];
    const column = columnFor(order, orderTasks);
    const stageTasks = DIVISION_FLOW.includes(column) ? orderTasks.filter((t) => t.divisi === column) : orderTasks;
    const deadline = isoDay(order.deadline);
    const stageTarget = sum(stageTasks, 'target_qty');
    const people = [...new Set(stageTasks.filter((t) => t.status !== 'completed').map((t) => employeeName.get(String(t.assigned_to))).filter(Boolean))];

    cards.get(column).push({
      id: String(order.id),
      invoice_no: order.invoice_no || '',
      order_name: order.order_name || '',
      customer_name: customerName.get(String(order.customer_id)) || '',
      jenis_category: order.jenis_category || '',
      status: order.status,
      deadline,
      overdue: Boolean(deadline) && deadline < today && order.status !== 'Done' && order.status !== 'Dikirim',
      qty: orderQty(orderTasks),
      stage_progress: stageTarget > 0 ? Math.min(1, sum(stageTasks, 'completed_qty') / stageTarget) : 0,
      task_count: orderTasks.length,
      completed_task_count: orderTasks.filter((t) => t.status === 'completed').length,
      needs_audit: orderTasks.some((t) => t.status === 'pending_audit'),
      people,
    });
  }

  return BOARD_COLUMNS.map(({ key, label }) => {
    const list = cards.get(key).sort(byDeadline);
    return { key, label, total: list.length, orders: list.slice(0, BOARD_COLUMN_LIMIT) };
  });
}

export async function getProductionBoard() {
  const [orders, tasks, customers, employees] = await Promise.all([
    OrdersRepo.getAll(),
    TasksRepo.getAll(),
    CustomersRepo.getAll(),
    EmployeesRepo.getAll(),
  ]);
  return buildProductionBoard({ orders, tasks, customers, employees, today: new Date().toISOString().slice(0, 10) });
}

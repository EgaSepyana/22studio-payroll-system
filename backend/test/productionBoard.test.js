import './helpers/testEnv.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import jwt from 'jsonwebtoken';

const { default: app } = await import('../app.js');
const { env } = await import('../config/env.js');
const models = await import('../google-sheet/models.js');
const { BOARD_COLUMNS, BOARD_COLUMN_LIMIT, buildProductionBoard, columnFor } = await import('../services/productionBoardService.js');
const { generateAgentKey } = await import('../utils/agentKeyUtils.js');
const { AGENT_SCOPES } = await import('../config/agentScopes.js');

const task = (over) => ({ id: 't', order_id: 'o1', divisi: 'Cutting', target_qty: 100, completed_qty: 0, assigned_to: '', status: 'open', ...over });
const order = (over) => ({ id: 'o1', customer_id: 'c1', order_name: 'Kaos Angkatan', status: 'On Progress', deadline: '2026-12-10', invoice_no: 'INV-1', jenis_category: 'KAOS', ...over });

// ---- columnFor -----------------------------------------------------------------

test('columns: not started, shipped, finished and in-flow orders', () => {
  assert.equal(columnFor(order({ status: 'Belum Di Proses' }), [task({ status: 'in_progress' })]), 'masuk');
  assert.equal(columnFor(order({ status: 'Desain Fix' }), []), 'masuk');
  assert.equal(columnFor(order({ status: 'On Progress' }), []), 'masuk');
  assert.equal(columnFor(order({ status: 'Done' }), [task({ status: 'completed' })]), 'pengiriman');
  assert.equal(columnFor(order({ status: 'Dikirim' }), [task()]), 'pengiriman');
  assert.equal(columnFor(order(), [task({ status: 'completed' }), task({ divisi: 'Sablon', status: 'completed' })]), 'pengiriman');
});

test('columns: an On Progress order sits where work is happening, else at the first unfinished step', () => {
  const tasks = [
    task({ divisi: 'Cutting', status: 'completed' }),
    task({ divisi: 'Sablon', status: 'in_progress' }),
    task({ divisi: 'Jahit', status: 'open' }),
  ];
  assert.equal(columnFor(order(), tasks), 'Sablon');
  assert.equal(columnFor(order(), [task({ divisi: 'Cutting', status: 'completed' }), task({ divisi: 'Jahit', status: 'open' }), task({ divisi: 'Finishing', status: 'open' })]), 'Jahit');
  assert.equal(columnFor(order(), [task({ divisi: 'Cutting', status: 'pending_audit' }), task({ divisi: 'Jahit', status: 'in_progress' })]), 'Cutting');
  assert.equal(columnFor(order(), [task({ divisi: 'Finishing', status: 'in_progress' }), task({ divisi: 'Jahit', status: 'in_progress' })]), 'Jahit');
});

// ---- buildProductionBoard ------------------------------------------------------

const base = {
  customers: [{ id: 'c1', name: 'Pelanggan A' }],
  employees: [{ id: 'e1', name: 'Budi' }, { id: 'e2', name: 'Sari' }],
  today: '2026-12-01',
};
const find = (board, key) => board.find((c) => c.key === key);

test('board has every column in order, even when empty', () => {
  const board = buildProductionBoard({ ...base, orders: [], tasks: [] });
  assert.deepEqual(board.map((c) => c.key), BOARD_COLUMNS.map((c) => c.key));
  assert.ok(board.every((c) => c.total === 0 && c.orders.length === 0));
});

test('card: quantity, stage progress, people, audit flag and customer', () => {
  const tasks = [
    task({ id: 't1', divisi: 'Cutting', status: 'completed', target_qty: 120, completed_qty: 120, assigned_to: 'e1' }),
    task({ id: 't2', divisi: 'Sablon', status: 'in_progress', target_qty: 100, completed_qty: 30, assigned_to: 'e1' }),
    task({ id: 't3', divisi: 'Sablon', status: 'in_progress', target_qty: 20, completed_qty: 0, assigned_to: 'e2' }),
    task({ id: 't4', divisi: 'Sablon', status: 'completed', target_qty: 10, completed_qty: 10, assigned_to: 'e2' }),
  ];
  const board = buildProductionBoard({ ...base, orders: [order()], tasks });
  const sablon = find(board, 'Sablon');
  assert.equal(sablon.total, 1);
  const card = sablon.orders[0];
  assert.equal(card.customer_name, 'Pelanggan A');
  assert.equal(card.qty, 130);
  assert.equal(card.stage_progress, 40 / 130);
  assert.deepEqual(card.people, ['Budi', 'Sari']);
  assert.equal(card.task_count, 4);
  assert.equal(card.completed_task_count, 2);
  assert.equal(card.needs_audit, false);
  assert.equal(card.overdue, false);

  const audit = buildProductionBoard({ ...base, orders: [order()], tasks: [task({ status: 'pending_audit' })] });
  assert.equal(find(audit, 'Cutting').orders[0].needs_audit, true);
});

test('orders picked up by the customer are not shown', () => {
  const board = buildProductionBoard({ ...base, orders: [order({ status: 'Di Ambil Costumer' })], tasks: [task({ status: 'completed' })] });
  assert.equal(board.reduce((n, c) => n + c.total, 0), 0);
});

test('overdue: past a valid deadline and not yet done; free-text deadlines count as none', () => {
  const orders = [
    order({ id: 'late', deadline: '2026-11-20' }),
    order({ id: 'today', deadline: '2026-12-01' }),
    order({ id: 'done-late', status: 'Done', deadline: '2026-11-20' }),
    order({ id: 'text', deadline: 'akhir bulan' }),
    order({ id: 'none', deadline: '' }),
  ];
  const board = buildProductionBoard({ ...base, orders, tasks: [] });
  const byId = Object.fromEntries(board.flatMap((c) => c.orders).map((o) => [o.id, o]));
  assert.equal(byId.late.overdue, true);
  assert.equal(byId.today.overdue, false);
  assert.equal(byId['done-late'].overdue, false);
  assert.equal(byId.text.overdue, false);
  assert.equal(byId.text.deadline, '');
});

test('cards sort by nearest deadline, empty last; a column is capped but keeps its total', () => {
  const orders = [
    order({ id: 'none', deadline: '', status: 'Belum Di Proses' }),
    order({ id: 'late', deadline: '2026-12-20', status: 'Belum Di Proses' }),
    order({ id: 'soon', deadline: '2026-12-02', status: 'Belum Di Proses' }),
  ];
  const masuk = find(buildProductionBoard({ ...base, orders, tasks: [] }), 'masuk');
  assert.deepEqual(masuk.orders.map((o) => o.id), ['soon', 'late', 'none']);

  const many = Array.from({ length: BOARD_COLUMN_LIMIT + 5 }, (_, i) => order({ id: `m${i}`, status: 'Belum Di Proses' }));
  const capped = find(buildProductionBoard({ ...base, orders: many, tasks: [] }), 'masuk');
  assert.equal(capped.total, BOARD_COLUMN_LIMIT + 5);
  assert.equal(capped.orders.length, BOARD_COLUMN_LIMIT);
});

// ---- over HTTP, repos faked ----------------------------------------------------

const REPOS = [models.OrdersRepo, models.TasksRepo, models.CustomersRepo, models.EmployeesRepo, models.UsersRepo];
const originals = REPOS.map((repo) => [repo, repo.getAll]);
let server;
let base_;
let agentKey;

test.before(async () => {
  const { key, prefix, hash } = generateAgentKey(env.agentKeySecret);
  agentKey = key;
  models.UsersRepo.getAll = async () => [
    { id: '50', username: 'agent-all', password: '', role: 'agent', employee_id: '', scopes: AGENT_SCOPES.join(','), api_key_hash: hash, api_key_prefix: prefix, disabled: '' },
  ];
  models.OrdersRepo.getAll = async () => [order({ id: '1' })];
  models.TasksRepo.getAll = async () => [task({ order_id: '1', status: 'in_progress', divisi: 'Jahit', assigned_to: 'e1' })];
  models.CustomersRepo.getAll = async () => [{ id: 'c1', name: 'Pelanggan A' }];
  models.EmployeesRepo.getAll = async () => [{ id: 'e1', name: 'Budi' }];
  server = app.listen(0);
  await once(server, 'listening');
  base_ = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => {
  for (const [repo, getAll] of originals) repo.getAll = getAll;
  server.close();
});

const token = (role) => jwt.sign({ id: '1', username: `${role}-user`, role }, env.jwtSecret);
const get = async (auth) => {
  const res = await fetch(`${base_}/api/dashboard/production-board`, { headers: auth ? { authorization: `Bearer ${auth}` } : {} });
  return { status: res.status, json: await res.json() };
};

test('production board route: admin and owner only; agents, other roles and anonymous refused', async () => {
  for (const role of ['admin', 'owner']) {
    const res = await get(token(role));
    assert.equal(res.status, 200, role);
    assert.equal(find(res.json.data, 'Jahit').orders[0].people[0], 'Budi');
  }
  for (const role of ['admin_produksi', 'employee']) assert.equal((await get(token(role))).status, 403, role);
  assert.equal((await get(agentKey)).status, 403);
  assert.equal((await get(null)).status, 401);
});

#!/usr/bin/env node
/**
 * zendo-mcp — Zendo board-dakı taskları Claude Code-a verən MCP server.
 *
 * Konfiqurasiya: layihə qovluğunun kökündəki `.zendo.json`
 *   { "api_url": "https://api.zendo.az/api/v1", "project_id": 42, "token": "..." }
 * Fayl cari qovluqdan yuxarı doğru axtarılır (və ya ZENDO_CONFIG env ilə verilir).
 * Token heç vaxt alət cavablarına yazılmır — Claude onu görmür.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { WORK_PROMPT, BUGS_PROMPT } from './prompts.js';

const CONFIG_NAME = '.zendo.json';
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// ─── Konfiqurasiya ────────────────────────────────────────────

function findConfigPath() {
  if (process.env.ZENDO_CONFIG) return path.resolve(process.env.ZENDO_CONFIG);
  let dir = process.cwd();
  for (;;) {
    const candidate = path.join(dir, CONFIG_NAME);
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Hər çağırışda yenidən oxunur — əməkdaş faylı Claude açıq ikən də dəyişə bilər. */
function loadConfig() {
  const file = findConfigPath();
  if (!file) {
    throw new UserError(
      `Bu qovluqda (və yuxarıdakılarda) ${CONFIG_NAME} tapılmadı (${process.cwd()}). ` +
      'Zendo-da "Claude Code" səhifəsindən bu layihə üçün faylın məzmununu kopyalayıb ' +
      `repo qovluğunun kökündə ${CONFIG_NAME} adı ilə saxlayın.`
    );
  }
  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new UserError(`${CONFIG_NAME} oxunmadı — JSON formatı səhvdir (${file}).`);
  }
  const projectId = Number(cfg.project_id);
  if (!cfg.token || !projectId || !cfg.api_url) {
    throw new UserError(`${CONFIG_NAME}-da api_url, project_id və token olmalıdır (${file}).`);
  }
  ensureGitExcluded(path.dirname(file));
  return { file, apiUrl: String(cfg.api_url).replace(/\/+$/, ''), projectId, token: String(cfg.token) };
}

/** `.zendo.json`-u lokal git ignore-a (.git/info/exclude) yazır — commit olunmasın, repoda iz qalmasın. */
const excludedDirs = new Set();
function ensureGitExcluded(dir) {
  if (excludedDirs.has(dir)) return;
  excludedDirs.add(dir);
  try {
    const gitDir = path.join(dir, '.git');
    if (!fs.existsSync(gitDir) || !fs.statSync(gitDir).isDirectory()) return; // worktree / git yoxdur
    const infoDir = path.join(gitDir, 'info');
    const excludeFile = path.join(infoDir, 'exclude');
    fs.mkdirSync(infoDir, { recursive: true });
    const current = fs.existsSync(excludeFile) ? fs.readFileSync(excludeFile, 'utf8') : '';
    const lines = current.split(/\r?\n/).map((l) => l.trim());
    if (!lines.includes(CONFIG_NAME) && !lines.includes(`/${CONFIG_NAME}`)) {
      const sep = current === '' || current.endsWith('\n') ? '' : '\n';
      fs.appendFileSync(excludeFile, `${sep}# zendo-mcp: token faylı commit olunmasın\n/${CONFIG_NAME}\n`);
    }
  } catch {
    // ignore yazıla bilmədisə də işi dayandırmırıq
  }
}

// ─── API ──────────────────────────────────────────────────────

class UserError extends Error {}

/** Token ilə sorğu göndərir və xam Response qaytarır (redirect-lər əl ilə, token yalnız eyni host-a). */
async function request(method, pathname, { query, body, accept = 'application/json' } = {}) {
  const cfg = loadConfig();
  const url = new URL(cfg.apiUrl + pathname);
  for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, String(v));

  // Redirect-ləri əl ilə izləyirik: fetch 301/302-də POST-u GET-ə çevirir (məs. http→https).
  // Token yalnız eyni host-a göndərilir.
  let res;
  let target = url;
  for (let hop = 0; ; hop++) {
    try {
      res = await fetch(target, {
        method,
        redirect: 'manual',
        headers: {
          'X-Api-Token': cfg.token,
          Accept: accept,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new UserError(`Zendo API-yə qoşulmaq alınmadı (${cfg.apiUrl}): ${e.message}`);
    }
    const location = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !location) break;
    const next = new URL(location, target);
    if (hop >= 3 || next.hostname !== url.hostname) {
      throw new UserError(`Zendo API yönləndirir (${res.status} → ${next.origin}). .zendo.json-dakı api_url-i yoxlayın — https:// ilə olmalıdır.`);
    }
    target = next;
  }
  return res;
}

async function api(method, pathname, opts = {}) {
  const res = await request(method, pathname, opts);
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }

  if (!res.ok) {
    const msg = (data && typeof data === 'object' && data.message) || `HTTP ${res.status}`;
    if (res.status === 401) throw new UserError(`Token etibarsızdır: ${msg}. Zendo-da "Claude Code" səhifəsindən yeni .zendo.json götürün.`);
    const err = new UserError(`Zendo: ${msg} (HTTP ${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// ─── Köməkçilər ───────────────────────────────────────────────

const ok = (data) => ({ content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }] });
const fail = (e) => ({ isError: true, content: [{ type: 'text', text: e instanceof UserError ? e.message : `Xəta: ${e?.message ?? e}` }] });
const wrap = (fn) => async (args) => { try { return await fn(args ?? {}); } catch (e) { return fail(e); } };

// ─── Server ───────────────────────────────────────────────────

const server = new McpServer({ name: 'zendo', version: '1.0.0' });

server.registerTool('zendo_project', {
  title: 'Zendo layihəsi',
  description: 'Bu qovluğa bağlı Zendo layihəsini (.zendo.json) və kimin adından işlədiyini göstərir. İşə başlamazdan əvvəl bağlantını yoxlamaq üçün.',
  inputSchema: {},
  annotations: { readOnlyHint: true },
}, wrap(async () => {
  const cfg = loadConfig();
  const project = await api('GET', '/external/claude/project', { query: { project_id: cfg.projectId } });
  return ok({ project: { id: project.id, name: project.name, description: project.description }, user: project.user, config_file: cfg.file });
}));

server.registerTool('zendo_my_tasks', {
  title: 'Mənim Claude tasklarım',
  description: 'Bu layihədə istifadəçiyə təyin olunmuş, Claude mənbə sütununda ("In Progress" və admin-in işarələdiyi əlavə sütunlar) olan və "Claude həll etsin" işarəli taskları qaytarır (claude_status və açıq asılılıqlarla). blocked=true olan task bağlandığı task Done olmadığı üçün İŞLƏNMƏMƏLİDİR. ' +
    'source: "regular" — Zanbug xətası olmayan tasklar (/mcp__zendo__work), "zanbug" — yalnız Zanbug xətalarının taskları (/mcp__zendo__bugs; hər birində zanbug.project_id / error_id var), "all" — hamısı.',
  inputSchema: {
    source: z.enum(['all', 'regular', 'zanbug']).default('all').describe('Hansı tasklar: regular | zanbug | all'),
  },
  annotations: { readOnlyHint: true },
}, wrap(async ({ source = 'all' } = {}) => {
  const cfg = loadConfig();
  const tasks = await api('GET', '/external/claude/tasks', { query: { project_id: cfg.projectId, source } });
  if (!tasks.length) {
    if (source === 'zanbug') {
      return ok('Claude-a verilmiş Zanbug xətası taskı yoxdur. Zanbug sütunundan task Claude-a belə verilir: (1) taskı özünə təyin et, (2) "Claude həll etsin" düyməsini bas, (3) taskı In Progress və ya admin-in "Claude bu sütundan götürsün" kimi işarələdiyi sütuna keçir. Bir sessiyada ən çox 10 xəta götürülür.');
    }
    return ok('Həll ediləcək task yoxdur. Task Claude-a verilmək üçün: (1) task detalında "Claude həll etsin" düyməsi basılmalı, (2) task istifadəçiyə təyin olunmalı, (3) In Progress sütununda və ya admin-in "Claude bu sütundan götürsün" kimi işarələdiyi sütunda olmalıdır.');
  }
  return ok(tasks);
}));

server.registerTool('zendo_get_task', {
  title: 'Task detalı',
  description: 'Taskın tam konteksti: zanbug (Zanbug xətasının taskıdırsa — doludur; xəta detalı üçün zendo_get_bug), təsvir, developer_notes (əməkdaşın Claude üçün yazdığı əlavə təlimat — prompt kimi əməl et), developer_files (developer əlavəsinin faylları — zendo_get_developer_file ilə endir), checklist, şərhlər, attachment-lər (link), təsvirdəki şəkillər, açıq asılılıqlar. Şəkillərə baxmaq üçün zendo_get_image istifadə et.',
  inputSchema: { task_id: z.number().int().positive().describe('Taskın Zendo id-si (zendo_my_tasks-dakı id)') },
  annotations: { readOnlyHint: true },
}, wrap(async ({ task_id }) => {
  const cfg = loadConfig();
  const task = await api('GET', `/external/claude/tasks/${task_id}`);
  if (task.project?.id !== cfg.projectId) {
    throw new UserError(`Task ${task.code} başqa layihəyə aiddir (${task.project?.name}) — bu qovluqda həll edilməməlidir.`);
  }
  return ok(task);
}));

server.registerTool('zendo_get_bug', {
  title: 'Zanbug xətasının detalı',
  description:
    'Zanbug taskının (zendo_get_task-da zanbug sahəsi dolu) xəta detalı, Zendo üzərindən: ' +
    'layihə kodunun stack-i (fayl:sətir — funksiya, kodsuz — kodu repoda özün oxu), issue statistikası ' +
    '(neçə variant, neçə dəfə, ilk/son tarix), eyni bug-ın variantları (ən çox 10) və son 2 request ' +
    '(method, url, parametr adları). Şəxsi məlumat maskalanıb. Hər task üçün BİR dəfə çağır.',
  inputSchema: { task_id: z.number().int().positive().describe('Taskın Zendo id-si') },
  annotations: { readOnlyHint: true },
}, wrap(async ({ task_id }) => {
  const cfg = loadConfig();
  const bug = await api('GET', `/external/claude/tasks/${task_id}/bug`);
  if (bug.project_id && bug.project_id !== cfg.projectId) {
    throw new UserError(`Task ${bug.code} başqa layihəyə aiddir — bu qovluqda həll edilməməlidir.`);
  }
  return ok(bug);
}));

server.registerTool('zendo_get_image', {
  title: 'Task şəklinə bax',
  description: 'Taskın attachment / təsvir / şərh şəklini endirib göstərir (ekran görüntüləri, dizayn). Yalnız zendo_get_task-ın qaytardığı linklər üçün.',
  inputSchema: { url: z.string().url().describe('Şəklin linki (zendo_get_task cavabından)') },
  annotations: { readOnlyHint: true },
}, wrap(async ({ url }) => {
  let res;
  try { res = await fetch(url); } catch (e) { throw new UserError(`Şəkil endirilmədi: ${e.message}`); }
  if (!res.ok) throw new UserError(`Şəkil endirilmədi (HTTP ${res.status})`);
  const type = (res.headers.get('content-type') || '').split(';')[0].trim();
  if (!type.startsWith('image/')) throw new UserError(`Bu link şəkil deyil (${type || 'naməlum tip'}).`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_IMAGE_BYTES) throw new UserError('Şəkil çox böyükdür (5 MB-dan artıq).');
  return { content: [{ type: 'image', data: buf.toString('base64'), mimeType: type }] };
}));

const MAX_DEV_FILE_BYTES = 30 * 1024 * 1024;
const MAX_INLINE_TEXT_BYTES = 200 * 1024;
const TEXT_TYPES = /^(text\/|application\/(json|xml|javascript|x-yaml|yaml|sql|x-sh|csv|x-httpd-php))/;

server.registerTool('zendo_get_developer_file', {
  title: 'Developer əlavəsinin faylını endir',
  description:
    'Developer əlavəsinə yüklənmiş faylı (zendo_get_task → developer_files) endirir. ' +
    'Fayl repodan KƏNAR müvəqqəti qovluğa yazılır və yolu qaytarılır — onu oxumaq / emal etmək üçün öz alətlərindən istifadə et ' +
    '(excel, pdf, zip və s.). Kiçik mətn faylının məzmunu və şəkil birbaşa cavabda da göstərilir. ' +
    'Bu faylları repoya kopyalama (task açıq şəkildə tələb etmirsə).',
  inputSchema: {
    task_id: z.number().int().positive(),
    file_id: z.number().int().positive().describe('developer_files[].id'),
  },
  annotations: { readOnlyHint: true },
}, wrap(async ({ task_id, file_id }) => {
  const res = await request('GET', `/external/claude/tasks/${task_id}/developer-files/${file_id}`);
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { msg = (await res.json()).message || msg; } catch { /* JSON deyil */ }
    if (res.status === 401) throw new UserError(`Token etibarsızdır: ${msg}`);
    throw new UserError(`Fayl endirilmədi: ${msg}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_DEV_FILE_BYTES) throw new UserError('Fayl çox böyükdür (30 MB-dan artıq).');

  const type = (res.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim();
  const disposition = res.headers.get('content-disposition') || '';
  const m = disposition.match(/filename\*=UTF-8''([^;]+)/i) || disposition.match(/filename="?([^";]+)"?/i);
  let name = `file-${file_id}`;
  if (m) { try { name = decodeURIComponent(m[1]); } catch { name = m[1]; } }
  name = path.basename(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || `file-${file_id}`;

  const dir = path.join(os.tmpdir(), 'zendo-mcp', `task-${task_id}`, String(file_id));
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, name);
  fs.writeFileSync(filePath, buf);

  const content = [{ type: 'text', text: `Fayl endirildi: ${filePath}\nTip: ${type}, ölçü: ${buf.length} bayt` }];
  if (type.startsWith('image/') && buf.length <= MAX_IMAGE_BYTES) {
    content.push({ type: 'image', data: buf.toString('base64'), mimeType: type });
  } else if (TEXT_TYPES.test(type) && buf.length <= MAX_INLINE_TEXT_BYTES) {
    content.push({ type: 'text', text: `--- ${name} ---\n${buf.toString('utf8')}` });
  }
  return { content };
}));

server.registerTool('zendo_set_status', {
  title: 'Claude statusunu dəyiş',
  description:
    'Taskın Claude statusunu dəyişir (board-dakı kartda görünür): ' +
    'queued — götürüldü, növbədədir; working — üzərində işlənir (kilid: başqa Claude götürə bilməz); ' +
    'ready — həll olundu, əməkdaş yoxlamalıdır; failed — həll edilə bilmədi. ' +
    'HTTP 409 qayıdırsa, task üzərində başqası işləyir — o taska toxunma. ' +
    'HTTP 423 qayıdırsa, task bağlandığı task Done olmadığı üçün bloklanıb — o taskı İŞLƏMƏ.',
  inputSchema: {
    task_id: z.number().int().positive(),
    status: z.enum(['queued', 'working', 'ready', 'failed']),
  },
}, wrap(async ({ task_id, status }) => ok(await api('PATCH', `/external/claude/tasks/${task_id}/status`, { body: { status } }))));

server.registerTool('zendo_add_comment', {
  title: 'Taska şərh yaz',
  description: 'Taska sistem şərhi yazır (taskın "Sistem" tabında görünür). Sadə mətn — markdown render olunmur, sətir sonları saxlanılır.',
  inputSchema: {
    task_id: z.number().int().positive(),
    content: z.string().min(1).max(10000).describe('Şərhin mətni (sadə mətn)'),
    kind: z.enum(['report', 'progress', 'failure']).default('report').describe('report — yekun hesabat, progress — ara qeyd, failure — alınmadı'),
  },
}, wrap(async ({ task_id, content, kind }) => {
  const event = { report: 'Claude · hesabat', progress: 'Claude · qeyd', failure: 'Claude · alınmadı' }[kind];
  const comment = await api('POST', `/external/tasks/${task_id}/comments`, { body: { content, event } });
  return ok({ id: comment.id, created_at: comment.created_at });
}));

server.registerPrompt('work', {
  title: 'Zendo tasklarımı həll et',
  description: 'In Progress-dəki (və Claude mənbəyi kimi işarələnmiş sütunlardakı) Claude işarəli tasklarımı götür, qruplaşdır, həll et, test et və "hazırdır" hesabatı yaz (commit etmədən).',
}, () => ({
  messages: [{ role: 'user', content: { type: 'text', text: WORK_PROMPT } }],
}));

server.registerPrompt('bugs', {
  title: 'Zanbug xətalarını düzəlt',
  description: 'Mənə verilmiş Zanbug xətası tasklarını götür: Zanbug-dan stack trace və variantları oxu, kök səbəbi tap, minimal fix et (commit etmədən), kod xətası olmayanları səbəbi ilə qaytar və hesabat yaz. Sessiyada ən çox 10 xəta.',
}, () => ({
  messages: [{ role: 'user', content: { type: 'text', text: BUGS_PROMPT } }],
}));

await server.connect(new StdioServerTransport());

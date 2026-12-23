'use strict';
const fs = require('fs'), path = require('path');
const ROOT = 'D:\\SourceCode\\Git\\Calllog_Processes';
const W = path.join(ROOT, '_work');
const rd = f => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
const arr = v => v == null ? [] : Array.isArray(v) ? v : [v];
const KEEP = [19,22,23,28,30,32,37,48,51,56,75,90,91,92,94,103,106,109,118,121,130,137,139,150,151,152,154,155,157,158,166,167,173,175,180,181,183,185,192,198,200,209,210,225,226,229,237,238,241,244];
const normDb = d => { d = String(d || '').trim(); if (!d) return 'FRTCallLogV2'; if (/^FRTCallLogV2/i.test(d)) return 'FRTCallLogV2'; return d; };
const fmtDt = s => { if (!s) return ''; const m = String(s).match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d)/); return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}` : String(s); };

const cats = rd(path.join(W, 'cats.json'));
const plan = fs.readFileSync(path.join(W, 'plan.csv'), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).slice(1).map(l => {
  const m = l.match(/^"?(\d+)"?,"?(\d+)"?,"?(\d+)"?,"?(\d+)"?,"?([^"]*)"?,"?(.*?)"?$/); return m ? { Id: +m[1], ParentId: +m[2], Cur: +m[3], Want: +m[4], Kids: m[5], Desc: m[6].replace(/""/g, '"') } : null;
}).filter(Boolean);
// use Description from cats.json (safer for unicode)
const catById = Object.fromEntries(cats.map(c => [c.Id, c]));
plan.forEach(p => { p.Desc = (catById[p.Id] || {}).Description || p.Desc; });

const ra = f => arr(rd(path.join(W, f)));
const stats = ra('req_stats.json'), steps = ra('req_steps.json'), forms = ra('req_forms.json'), slas = ra('slas.json'), assign = ra('assign.json');

const types = KEEP.map(id => {
  const t = rd(path.join(ROOT, 'typeid_json', id + '.json'));
  t.typeId = id;
  const c = catById[id] || {};
  t.typeName = t.typeName || c.Description || '';
  t.parentId = t.parentId != null ? t.parentId : c.ParentId;
  t.parentName = (catById[c.ParentId] || {}).Description || t.parentName || '';
  t.summary = t.summary || '';
  t.createdBy = t.createdBy || 'unknown';
  t.usesPOS = !!t.usesPOS;
  t.posRefs = arr(t.posRefs).map(p => ({ ...p, db: normDb(p.db), evidence: arr(p.evidence).join('; ') }));
  t.stepsInfo = arr(t.stepsInfo);
  t.stages = t.stages || {};
  for (const k of ['create', 'conversation', 'reply', 'changeStep', 'complete', 'other']) {
    const s = t.stages[k] = t.stages[k] || {};
    s.inputs = arr(s.inputs); s.validation = arr(s.validation); s.steps = arr(s.steps); s.evidence = arr(s.evidence);
    if (typeof s.assign !== 'string') s.assign = s.assign ? JSON.stringify(s.assign) : '';
    if (!s.mode && k !== 'other') s.mode = 'unknown';
  }
  t.nodes = arr(t.nodes).map(n => ({ ...n, db: (n.kind === 'sp' || n.kind === 'table') ? normDb(n.db) : (n.db || ''), label: String(n.label || n.id) }));
  const ids = new Set(t.nodes.map(n => n.id));
  t.edges = arr(t.edges).filter(e => ids.has(e.from) && ids.has(e.to));
  t.sps = arr(t.sps).map(s => ({ ...s, db: normDb(s.db), crossDb: arr(s.crossDb) }));
  t.tables = arr(t.tables).map(s => ({ ...s, db: normDb(s.db) }));
  t.externalCalls = arr(t.externalCalls);
  t.potentialIssues = arr(t.potentialIssues); t.unknowns = arr(t.unknowns);
  t.prod = t.prod || { summary: '', differences: [] }; t.prod.differences = arr(t.prod.differences); t.prod.notes = arr(t.prod.notes); t.prod.betaOnly = arr(t.prod.betaOnly); t.prod.prodOnly = arr(t.prod.prodOnly);
  t.sps.forEach(s => { s.prodStatus = s.prodStatus || ''; }); t.nodes.forEach(n => { if (n.kind !== 'sp') delete n.prodStatus; });
  const st = stats.find(x => x.TypeId === id) || {};
  t.stats = {
    total: st.total, firstCreate: fmtDt(st.firstCreate), lastCreate: fmtDt(st.lastCreate), maxStep: st.maxStep,
    steps: steps.filter(x => x.TypeId === id).sort((a, b) => a.StepNo - b.StepNo).map(x => ({ StepNo: x.StepNo, n: x.n })),
    forms: forms.filter(x => x.TypeId === id).map(x => ({ FromForm: x.FromForm, n: x.n }))
  };
  t.slas = slas.filter(x => x.TypeId === id).map(x => ({ ItemId: x.ItemId, StepNo: x.StepNo, TimeClose: x.TimeClose, TimeReply: x.TimeReply }));
  t.assign = assign.filter(x => x.TypeId === id).map(x => ({ PermissionId: x.PermissionId, n: x.n, a: x.a }));
  return t;
});

// SP index
const spMap = new Map();
for (const t of types) for (const s of t.sps) {
  if (s.name == null) continue;
  const key = (s.db + '|' + String(s.name).toLowerCase());
  let e = spMap.get(key);
  if (!e) { e = { name: s.name, db: s.db, isPOS: false, from: new Set(), types: new Set(), crossDb: new Set() }; spMap.set(key, e); }
  e.isPOS = e.isPOS || !!s.isPOS || /^(POS_HNI|FRT_POS)$/i.test(s.db);
  if (s.calledFrom) e.from.add(String(s.calledFrom).startsWith('code') ? 'code' : String(s.calledFrom).startsWith('sp') ? 'sp' : String(s.calledFrom));
  e.types.add(t.typeId);
  s.crossDb.forEach(x => e.crossDb.add(x));
  if (s.crossDb.some(x => /POS_HNI|FRT_POS/i.test(x))) e.touchPOS = true;
}
const spIndex = [...spMap.values()].map(e => ({ name: e.name, db: e.db, isPOS: e.isPOS || !!e.touchPOS, from: [...e.from], types: [...e.types].sort((a, b) => a - b), crossDb: [...e.crossDb], n: (e.name + ' ' + e.db + ' ' + [...e.crossDb].join(' ')).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase() }))
  .sort((a, b) => a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1);

const today = new Date().toISOString().slice(0, 10);
const pc = JSON.parse(fs.readFileSync(path.join(W, 'prod_compare.json'), 'utf8'));
const prodCmp = { sp: { prod: pc.sp.prod, beta: pc.sp.beta, same: pc.sp.same, diff: pc.sp.diff.length, onlyProd: pc.sp.onlyProd.length, onlyBeta: pc.sp.onlyBeta.length }, tables: { prod: pc.tables.prod, beta: pc.tables.beta, diff: pc.tables.diff, onlyProd: pc.tables.onlyProd, onlyBeta: pc.tables.onlyBeta } };
const DATA = { meta: { generated: today, commit: 'b18a492 (origin/master) + ProductionInfo' }, cats, plan, types, spIndex, prodCmp };
let json = JSON.stringify(DATA).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const tpl = fs.readFileSync(path.join(W, 'template.html'), 'utf8');
const html = tpl.replace('/*__DATA__*/null', () => json);
fs.writeFileSync(path.join(ROOT, 'CallLog_TypeId_Dictionary.html'), html, 'utf8');
console.log('HTML', (html.length / 1048576).toFixed(2), 'MB');

/* ================= Markdown ================= */
const SN = { create: 'Tạo mới', conversation: 'Trao đổi (Conversation)', reply: 'Trả lời (Reply)', changeStep: 'ChangeStep', complete: 'Hoàn tất (Complete)', other: 'Khác (hủy / job / email / auto)' };
const MODE = { code: 'Code C# (màn hình)', sp: 'Stored Procedure', both: 'Code + SP', default: 'Nhánh mặc định', none: 'Không có', unknown: 'Chưa xác định' };
const md = s => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
const L = [];
const P = x => L.push(x);
P('# Từ điển luồng xử lý CallLog theo TypeId');
P('');
P(`> Sinh tự động ngày ${today}. Nguồn: repo \`CallLogInsideWeb\` (master, ${DATA.meta.commit}), DB \`FRTCallLogV2\` (mssql-calllog, beta 10.201.129.60), DB \`POS_HNI\` và tài liệu \`Calllog_Processes\`.`);
P('> Bản đọc trực quan (treeview, sơ đồ màu, tìm kiếm): `CallLog_TypeId_Dictionary.html`.');
P('> **Đã đối chiếu với PRODUCTION** (`ProductionInfo/Schema_Table_SP_Calllog.sql`: 270 bảng + 1635 SP FRTCallLogV2). Production là nguồn chân lý; SP ở DB khác (POS_HNI/FRT_POS, FRTInsideV2, FRT_BW, MPOS…) chưa có bản production nên đánh `chưa có bản PROD`. Số lượng/bước/Permissions/SLA lấy từ DB beta (file production không có dữ liệu).');
P('');
P('## Chú giải');
P('- **POS** = luồng có gọi SP/bảng trong DB `POS_HNI` hoặc `FRT_POS` (POS tạo calllog bằng SP POS, hoặc calllog gọi ngược POS).');
P('- Thứ tự luồng: **Tạo mới → Trao đổi (Conversation) → Trả lời (Reply) → ChangeStep → Hoàn tất (Complete)** (+ nhánh khác).');
P('- Mỗi mục “Sơ đồ” là mermaid (xem được trên GitLab/GitHub/VS Code). Màu: xanh dương = code C#, xanh lá = SP FRTCallLogV2, cam = POS_HNI, đỏ = FRT_POS, tím = FRTInsideV2, nâu = FRT_BW, hồng = MPOS, vàng = job, xám = bảng/UI/DB khác.');
P('');
P('## Bảng tổng hợp');
P('');
P('| TypeId | Tên | Nhóm cha | Tạo từ | POS | #Calllog (beta) | #SP | Tin cậy |');
P('|---|---|---|---|---|---|---|---|');
for (const t of types) P(`| [${t.typeId}](#typeid-${t.typeId}) | ${md(t.typeName)} | ${t.parentId} - ${md(t.parentName)} | ${MODE[t.stages.create.mode] || t.stages.create.mode} | ${t.usesPOS ? '**POS**' : ''} | ${t.stats.total ?? ''} | ${t.sps.length} | ${t.confidence || ''} |`);
P('');
P(`**TypeId gọi POS (${types.filter(t => t.usesPOS).length}):** ` + types.filter(t => t.usesPOS).map(t => t.typeId).join(', '));
P('');
P(`**TypeId không gọi POS (${types.filter(t => !t.usesPOS).length}):** ` + types.filter(t => !t.usesPOS).map(t => t.typeId).join(', '));
P('');
P('---');

const mmColor = n => {
  if (n.kind === 'sp' || n.kind === 'table') {
    const c = { FRTCallLogV2: ['#2e7d32', '#e8f5e9'], POS_HNI: ['#ef6c00', '#fff3e0'], FRT_POS: ['#c62828', '#ffebee'], FRTInsideV2: ['#6a1b9a', '#f3e5f5'], FRT_BW: ['#6d4c41', '#efebe9'], MPOS: ['#ad1457', '#fce4ec'] }[n.db] || ['#455a64', '#eceff1'];
    return n.kind === 'sp' ? `fill:${c[0]},stroke:${c[0]},color:#fff` : `fill:${c[1]},stroke:${c[0]},color:#222`;
  }
  return ({ ui: 'fill:#cfd8dc,stroke:#78909c,color:#222', controller: 'fill:#1565c0,stroke:#0d47a1,color:#fff', csharp: 'fill:#64b5f6,stroke:#1976d2,color:#111', api: 'fill:#b2ebf2,stroke:#00acc1,color:#111', job: 'fill:#fff59d,stroke:#f9a825,color:#111' })[n.kind] || 'fill:#eee,stroke:#999';
};
const mlabel = s => String(s).replace(/["`\[\]\(\)\{\}<>|#;]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 48);

for (const t of types) {
  P('');
  P(`<a id="typeid-${t.typeId}"></a>`);
  P(`## TypeId ${t.typeId} - ${t.typeName}${t.usesPOS ? '  🅿️ POS' : ''}`);
  P('');
  P(`- **Nhóm cha:** ${t.parentId} - ${t.parentName}`);
  P(`- **Tạo bởi:** ${t.createdBy} · **Gọi POS:** ${t.usesPOS ? 'CÓ (POS_HNI/FRT_POS)' : 'không'} · **Độ tin cậy:** ${t.confidence || '?'}`);
  const c = catById[t.typeId] || {};
  P(`- **Categories:** StepTotal=${c.StepTotal}, Status hiện tại=${c.Status} (1=active, 0=inactive, 2=deleted)`);
  P(`- **Dữ liệu beta:** ${t.stats.total ?? '?'} calllog, từ ${t.stats.firstCreate || '?'} đến ${t.stats.lastCreate || '?'}, StepNo tối đa ${t.stats.maxStep ?? '?'}` + (t.stats.steps.length ? ` (phân bố: ${t.stats.steps.map(x => `step${x.StepNo}=${x.n}`).join(', ')})` : ''));
  P('');
  P('### Tóm tắt');
  P(t.summary);
  if (t.prod && (t.prod.summary || t.prod.differences.length)) {
    P('');
    P('### 🔀 Khác biệt PRODUCTION so với BETA');
    P(t.prod.summary || '');
    if (t.prod.differences.length) {
      P('');
      P('| Khu vực | Đối tượng | BETA | PRODUCTION | Tác động | Evidence |');
      P('|---|---|---|---|---|---|');
      t.prod.differences.forEach(x => P(`| ${md(SN[x.area] || x.area)} | \`${md(x.object)}\` | ${md(x.betaBehavior)} | ${md(x.prodBehavior)} | ${md(x.impact)} | ${md(x.evidence)} |`));
    }
    if (t.prod.betaOnly.length) P('\n**SP chỉ có ở BETA:** ' + t.prod.betaOnly.map(x => '`' + x + '`').join(', '));
    if (t.prod.prodOnly.length) P('\n**SP chỉ có ở PRODUCTION (có caller):** ' + t.prod.prodOnly.map(x => '`' + x + '`').join(', '));
    if (t.prod.notes.length) { P(''); t.prod.notes.forEach(x => P(`- ${x}`)); }
  }
  if (t.stepsInfo.length) {
    P('');
    P('### Các bước xử lý (StepNo)');
    P('| Bước | Tên | Người xử lý | Ghi chú |');
    P('|---|---|---|---|');
    t.stepsInfo.forEach(s => P(`| ${md(s.stepNo)} | ${md(s.name)} | ${md(s.who)} | ${md(s.note)} |`));
  }
  const order = ['create', 'conversation', 'reply', 'changeStep', 'complete', 'other'];
  order.forEach((k, i) => {
    const s = t.stages[k];
    P('');
    P(`### ${i + 1}. ${SN[k]}${s.mode ? ' — ' + (MODE[s.mode] || s.mode) : ''}`);
    P(s.summary || '_Không có thông tin_');
    if (k === 'create') {
      if (s.inputs.length) { P(''); P('**Thông tin tạo:**'); s.inputs.forEach(x => P(`- ${x}`)); }
      if (s.validation.length) { P(''); P('**Validate:**'); s.validation.forEach(x => P(`- ${x}`)); }
      if (s.assign) { P(''); P(`**Người xử lý:** ${s.assign}`); }
    }
    if (s.steps.length) { P(''); P('**Thứ tự xử lý:**'); s.steps.forEach((x, j) => P(`${j + 1}. ${String(x).replace(/^\s*\d+[\.\)]\s*/, '')}`)); }
    if (s.evidence.length) { P(''); P('_Evidence:_ ' + s.evidence.map(e => '`' + String(e).replace(/`/g, "'") + '`').join(', ')); }
  });
  P('');
  P(`### Danh sách SP / hàm được gọi (${t.sps.length})`);
  if (t.sps.length) {
    P('| SP / hàm | DB | Gọi từ | Caller | Giai đoạn | PROD vs BETA | Mục đích | Gọi DB khác |');
    P('|---|---|---|---|---|---|---|---|');
    const ord = Object.fromEntries(order.map((k, i) => [k, i]));
    [...t.sps].sort((a, b) => (ord[a.stage] ?? 9) - (ord[b.stage] ?? 9)).forEach(s =>
      P(`| \`${md(s.name)}\` | ${s.db}${s.isPOS || /^(POS_HNI|FRT_POS)$/.test(s.db) ? ' **(POS)**' : ''} | ${s.calledFrom === 'code' ? 'code C#' : s.calledFrom === 'sp' ? 'SP' : md(s.calledFrom)} | ${md(s.caller)} | ${md(SN[s.stage] || s.stage)} | ${({same:'giống',changed:'**KHÁC**',betaOnly:'chỉ BETA',prodOnly:'chỉ PROD',unverified:'chưa có bản PROD'})[s.prodStatus] || ''}${s.prodNote ? ': ' + md(s.prodNote) : ''} | ${md(s.purpose)} | ${s.crossDb.map(md).join('<br>')} |`));
  } else P('_Không có_');
  if (t.tables.length) {
    P('');
    P('### Bảng dữ liệu');
    P('| Bảng | DB | Thao tác | Giai đoạn | Ghi chú |');
    P('|---|---|---|---|---|');
    t.tables.forEach(x => P(`| \`${md(x.name)}\` | ${x.db} | ${md(x.op)} | ${md(SN[x.stage] || x.stage)} | ${md(x.note)} |`));
  }
  if (t.externalCalls.length) {
    P('');
    P('### API / dịch vụ ngoài');
    P('| Đích | Từ | Giai đoạn | Mục đích |');
    P('|---|---|---|---|');
    t.externalCalls.forEach(x => P(`| ${md(x.target)} | ${md(x.from)} | ${md(SN[x.stage] || x.stage)} | ${md(x.purpose)} |`));
  }
  if (t.usesPOS) {
    P('');
    P('### 🅿️ Tham chiếu POS (POS_HNI / FRT_POS)');
    P('| Đối tượng | DB | Loại | Vai trò | Gọi từ | Giai đoạn |');
    P('|---|---|---|---|---|---|');
    t.posRefs.forEach(p => P(`| \`${md(p.object)}\` | ${p.db} | ${md(p.kind)} | ${md(p.role)} | ${md(p.calledFrom)} | ${md(SN[p.stage] || p.stage)} |`));
  }
  if (t.nodes.length) {
    P('');
    P('### Sơ đồ luồng (mermaid)');
    P('```mermaid');
    P('flowchart LR');
    const byStage = {};
    t.nodes.forEach(n => { (byStage[n.stage || 'other'] = byStage[n.stage || 'other'] || []).push(n); });
    order.forEach(k => {
      if (!byStage[k]) return;
      P(`  subgraph S_${k}["${SN[k]}"]`);
      byStage[k].forEach(n => {
        const lb = mlabel(n.label) + ((n.kind === 'sp' || n.kind === 'table') ? ' · ' + n.db : '');
        const shape = n.kind === 'table' ? `[("${lb}")]` : n.kind === 'ui' ? `(["${lb}"])` : n.kind === 'api' ? `{{"${lb}"}}` : `["${lb}"]`;
        P(`    ${'n' + n.id.replace(/[^A-Za-z0-9_]/g, '_')}${shape}`);
      });
      P('  end');
    });
    t.edges.forEach(e => {
      const a = 'n' + e.from.replace(/[^A-Za-z0-9_]/g, '_'), b = 'n' + e.to.replace(/[^A-Za-z0-9_]/g, '_');
      P(e.label ? `  ${a} -->|"${mlabel(e.label).slice(0, 28)}"| ${b}` : `  ${a} --> ${b}`);
    });
    t.nodes.forEach(n => P(`  style n${n.id.replace(/[^A-Za-z0-9_]/g, '_')} ${mmColor(n)}`));
    P('```');
  }
  if (t.potentialIssues.length || t.unknowns.length) {
    P('');
    P('### Lưu ý / chưa xác minh');
    if (t.potentialIssues.length) { P('**Điểm bất thường / rủi ro:**'); t.potentialIssues.forEach(x => P(`- ${x}`)); }
    if (t.unknowns.length) { P(''); P('**Chưa xác minh được:**'); t.unknowns.forEach(x => P(`- ${x}`)); }
  }
  P('');
  P('---');
}
fs.writeFileSync(path.join(ROOT, 'CallLog_TypeId_Dictionary.md'), L.join('\n'), 'utf8');
console.log('MD lines', L.length);

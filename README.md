# zendo-mcp

Zendo board-dakı taskları Claude Code-a verən MCP server. Claude sizə təyin olunmuş tasklar arasından **In Progress** sütunundakı (və admin-in "Claude bu sütundan götürsün" kimi işarələdiyi sütunlardakı) **"Claude həll etsin"** işarəli olanları özü götürür və lokalda həll edir. Sonra mövcud testləri işlədir və taska **"hazırdır"** hesabatı yazır.

İş zamanı board-a yeni task düşərsə, Claude bitirəndən sonra siyahını yenidən yoxlayır və yeni taskları da götürür (ən çox 5 raund). Sessiyanı dayandırmaq lazım deyil.

Claude **commit etmir**. Yoxlamaq, commit etmək və taskı WT-yə keçirmək sizin işinizdir.

Ətraflı təlimat: Zendo → sol menyu → **Claude Code** səhifəsi.

## Quraşdırma (bir dəfə)

Clone etmək lazım deyil:

```bash
# Windows — PowerShell ('--' dırnaqda olmalıdır)
claude mcp add --scope user zendo '--' cmd /c npx -y github:cargombo/zendo-mcp

# Windows — CMD / Git Bash
claude mcp add --scope user zendo -- cmd /c npx -y github:cargombo/zendo-mcp

# macOS / Linux / WSL
claude mcp add --scope user zendo -- npx -y github:cargombo/zendo-mcp
```

- Tələblər: Node.js 18+ və git.
- `npx` paketi ilk dəfə yükləyib keş edir. Yeni versiyalar avtomatik gəlir.

## Hər layihə üçün `.zendo.json`

Layihə repo qovluğunun kökündə saxlayın. Məzmunu Zendo-dakı **Claude Code** səhifəsindən kopyalayın:

```json
{
  "api_url": "https://api.zendo.az/api/v1",
  "project_id": 42,
  "token": "..."
}
```

- MCP faylı avtomatik `.git/info/exclude`-a əlavə edir, ona görə fayl **commit olunmur**.
- Fayl cari qovluqdan yuxarıya doğru axtarılır. Başqa yer üçün `ZENDO_CONFIG` env dəyişənindən istifadə edin.

## İstifadə

Layihə qovluğunda Claude Code açın və bunu yazın:

```
/mcp__zendo__work
```

Zanbug xətalarının taskları `/mcp__zendo__work`-a düşmür, onlar üçün ayrıca əmr var:

```
/mcp__zendo__bugs
```

### `/mcp__zendo__bugs` — Zanbug xətalarını düzəltmək

Taskı Claude-a vermək üçün Zanbug sütunundakı taskı özünüzə təyin edin, **"Claude həll etsin"** düyməsini basın və taskı In Progress-ə (və ya Claude mənbəyi sütununa) keçirin. Claude:

1. Xətanın stack-ini, eyni bug-ın variantlarını və son request-ləri oxuyur (`zendo_get_bug`).
2. Xətanı bu repoda tapır və təsnif edir:
   - **kod xətası** — kök səbəbi minimal fix ilə düzəldir (xətanı susdurmur);
   - **səs-küy** (skaner 404-ləri, validasiya) — düzgün idarə edir;
   - **kod xətası deyil** (disk, DB, icazə, üçüncü tərəf) — kodu dəyişmir, taskı səbəb və infrastruktur tövsiyəsi ilə `failed` edir;
   - **məlumat çatmır** — suallarla `failed` edir.
3. Mövcud testləri işlədir və hesabat yazır: kök səbəb, əhatə olunan hallar, deploy-dan sonra nəyə baxmaq lazımdır.

Bir sessiyada ən çox 10 xəta götürülür. Claude Zanbug-da xətanın statusunu dəyişmir: task Done olanda Zanbug onu özü resolved edir, xəta qayıtsa task geri açılır.

Xəta detalını (layihə kodunun stack-i, eyni bug-ın variantları, son request-lər) Claude `zendo_get_bug` ilə **Zendo üzərindən** alır — Zendo onu Zanbug-dan server-server götürür. Claude Zanbug-a qoşulmur, əməkdaşa Zanbug token-i lazım deyil. Cavab yığcamdır (kod sətirləri yoxdur, Claude kodu repoda özü oxuyur): bir xəta üçün təxminən 1.5–3 min token.

## Alətlər

| Alət | Nə edir |
|---|---|
| `zendo_project` | `.zendo.json` bağlantısını yoxlayır |
| `zendo_my_tasks` | Mənə təyin olunmuş, In Progress-də (və ya Claude mənbə sütununda) olan, Claude işarəli tasklar. `source`: `regular` / `zanbug` / `all` |
| `zendo_get_task` | Taskın təsviri, checklist-i, şərhləri, attachment-ləri, asılılıqları; Zanbug taskında `zanbug` (layihə və xəta id-si, link) |
| `zendo_get_bug` | Zanbug taskının xəta detalı Zendo üzərindən: layihə kodunun stack-i, variantlar, son request-lər (yığcam, maskalı) |
| `zendo_get_image` | Taskdakı şəklə baxmaq |
| `zendo_get_developer_file` | Developer əlavəsinin faylını müvəqqəti qovluğa endirir (excel, pdf, log və s.) |
| `zendo_set_status` | `queued` / `working` / `ready` / `failed` (`working` = kilid) |
| `zendo_add_comment` | Taska sistem şərhi yazmaq |

## Tövsiyə olunan Claude Code ayarları (`~/.claude/settings.json`)

```json
{
  "permissions": {
    "deny": [
      "Bash(git commit:*)",
      "Bash(git push:*)",
      "Read(**/.zendo.json)",
      "Edit(**/.zendo.json)"
    ]
  }
}
```

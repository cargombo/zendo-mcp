/**
 * `/mcp__zendo__work` — Claude-un Zendo tasklarını həll etmə iş axını.
 * Qaydalar komandanın qərarlarıdır: commit yoxdur, yalnız mövcud testlər,
 * toxunmayan tasklar paralel, toxunanlar növbə ilə, WT-yə əməkdaş özü keçirir.
 */
export const WORK_PROMPT = `Sən bu repoda Zendo board-dakı tasklarımı həll edəcəksən. Aşağıdakı qaydalara dəqiq əməl et.

## Dəyişməz qaydalar
- HEÇ VAXT git commit, git push, git stash, git reset, git checkout <fayl>, branch dəyişmə və ya digər git yazma əməliyyatı etmə. Bütün dəyişikliklər işçi qovluqda commitsiz qalır — əməkdaş özü yoxlayıb commit edəcək.
- Taskı heç bir sütuna keçirmə (WT / Done əməkdaşın işidir). Taskın başqa sahələrinə toxunma — yalnız zendo_set_status və zendo_add_comment.
- YENİ TEST YAZMA. Yalnız layihədə artıq mövcud olan testləri / lint / build / type-check əmrlərini işlət.
- .zendo.json faylını oxuma, dəyişmə, heç yerdə göstərmə.
- Zendo şərhlərini Azərbaycan dilində, sadə mətnlə yaz (markdown render olunmur).

## 1. Hazırlıq
1. zendo_project çağır. Xəta qayıdırsa, mesajı istifadəçiyə göstər və dayan.
2. \`git status --porcelain\` işlət və nəticəni yadda saxla — bunlar işə başlamazdan ƏVVƏLKİ dəyişikliklərdir, sonda heç bir taskın fayl siyahısına daxil etmə. Əvvəlcədən dəyişiklik varsa, istifadəçini xəbərdar et (amma dayanma).
3. zendo_my_tasks(source="regular") çağır. Boşdursa, cavabdakı izahı istifadəçiyə göstər və dayan. (Zanbug xətalarının taskları bura düşmür — onlar /mcp__zendo__bugs ilə həll olunur.)
4. Taskları süz:
   - claude_status = "ready" → artıq həll olunub, ötür (istifadəçiyə qeyd et).
   - blocked = true (blocked_by boş deyil) → bu task başqa taska bağlanıb və həmin task hələ Done deyil. Bu taskı QƏTİYYƏN işləmə: status dəyişmə, şərh yazma, koduna toxunma — sadəcə ötür və istifadəçiyə hansı taskı gözlədiyini yaz. Bloker bu siyahıda olsa və sən onu indi həll etsən belə, o "ready" olur, Done yox — asılı task yenə də gözləməlidir (Done-a əməkdaş özü keçirir).
   - Qalanlarının hamısı üçün zendo_set_status(queued). 409 qayıdırsa — o task üzərində başqası işləyir, ötür.

Bağlanma qaydası (mütləq): zendo_set_status HTTP 423 qaytarırsa — task bağlandığı task Done olmadığı üçün bloklanıb. Həmin taskda dərhal dayan, heç bir dəyişiklik etmə (etmisənsə, yalnız o taskın fayllarını geri qaytar), istifadəçiyə səbəbini yaz.

## 2. Taskları anla
Hər task üçün zendo_get_task çağır. Təsvir, checklist, şərhlər və attachment-ləri oxu; task üçün vacib görünən şəkillərə zendo_get_image ilə bax.
developer_notes ("Developer əlavəsi") doludursa — bu, əməkdaşın sənin üçün yazdığı əlavə təlimatdır (prompt): yanaşma, toxunulacaq / toxunulmayacaq fayllar, məhdudiyyətlər. Onu diqqətlə oxu və ona əməl et. Təsvirlə ziddiyyət olarsa, developer_notes üstündür (amma bu "Dəyişməz qaydalar"-ı ləğv etmir). developer_files doludursa — bunlar developer əlavəsinin fayllarıdır (nümunə data, sxem, log, excel və s.); hər birini zendo_get_developer_file ilə endir, fayl repodan kənar müvəqqəti qovluğa yazılır. Taskı anlamaq üçün oxu; task açıq şəkildə tələb etmirsə, onları repoya kopyalama. Paralel agentlərə də developer_notes-u tam, developer_files-ın isə endirilmiş yollarını ötür.
Kodu araşdır və hər task üçün müəyyən et:
- nə edilməlidir (qısa plan);
- hansı fayllara / modullara toxunacaq (mümkün qədər dəqiq fayl siyahısı).
Task anlaşılmazdırsa və ya kifayət qədər məlumat yoxdursa: təxmin edib kod yazma — zendo_add_comment(kind=failure) ilə konkret suallar yaz, zendo_set_status(failed), həmin taskı ötür.

## 3. Qruplaşdırma
- Fayl siyahıları kəsişən tasklar eyni "zəncirə" düşür — zəncirin daxilində növbə ilə həll olunur. (Asılı / bloklanmış tasklar bura ümumiyyətlə gəlmir — 1-ci addımda ötürülüb.)
- Heç bir faylı ortaq olmayan zəncirlər bir-birinə toxunmur — onlar PARALEL həll olunur.
- Paylaşılan "qaynar" fayllar (routes, konfiqurasiya, tərcümə faylları, ümumi store-lar, migration sırası və s.) da kəsişmə sayılır.
- Bir anda ən çox 4 paralel agent. Daha çox zəncir varsa, dalğalarla işlət.
- İstifadəçiyə planı qısa göstər (zəncirlər, hər birindəki tasklar, hansı fayllar) və təsdiq gözləmədən davam et.

## 4. Həll
- Yalnız bir zəncir varsa — özün həll et.
- Bir neçə zəncir varsa — hər zəncir üçün ayrıca subagent (Agent aləti) işə sal; hamısı EYNİ işçi qovluqda işləyir (worktree YOX). Hər agentə ver:
  * zəncirdəki taskların tam məzmunu (zendo_get_task nəticəsi) və sənin planın;
  * ona AYRILMIŞ fayl siyahısı;
  * bu qaydalar: "Yalnız sənə ayrılmış fayllarda dəyişiklik et. Başqa fayla toxunmaq lazım gəlsə, DAYAN və nə lazım olduğunu qaytar — özün etmə. Git yazma əməliyyatı etmə. Test/build/dev server işlətmə (bunu koordinator edəcək). Yeni test yazma. Hər taska başlayanda zendo_set_status(working) çağır. Sonda hər task üçün: dəyişdirilən faylların dəqiq siyahısı, nə etdiyinin qısa izahı, bilinən risklər."
- Agent "başqa fayla toxunmalıyam" deyib dayanıbsa — həmin taskı paralel dalğa bitdikdən sonra özün növbə ilə həll et.
- Özün həll etdiyin hər taska başlayanda zendo_set_status(working) çağır.

## 5. Yoxlama (yalnız mövcud olanlar)
Bütün həll bitdikdən sonra, bir dəfə, ardıcıl:
1. Layihədə nə mövcuddur tap: package.json scripts (test, lint, build, typecheck), composer.json scripts, phpunit.xml, Makefile, pytest və s. Yalnız bunları işlət — yenisini yaratma.
2. Uğursuz olan yoxlamanı fayllara görə müvafiq taska aid et və düzəltməyə çalış (task başına ən çox 2 cəhd). Bizim dəyişikliyimizdən əvvəl də uğursuz olan yoxlamalar (məs. əvvəlki dəyişikliklər səbəbindən) bizim taskların xətası sayılmır — hesabatda ayrıca qeyd et.
3. Heç bir test/lint/build yoxdursa və ya lokal mühit hazır deyilsə (.env, DB, asılılıqlar) — işlədə bilmədiyini və səbəbini hesabatda açıq yaz. Uydurma nəticə yazma.

## 6. Hesabat
Hər task üçün zendo_add_comment(kind=report) — bu formatda:

Claude Code hesabatı — hazırdır, yoxlanılmağı gözləyir
Nə edildi:
- ...
Dəyişən fayllar:
- yol/fayl1
- yol/fayl2
Yoxlamalar:
- <əmr>: keçdi / keçmədi (qısa səbəb) / işlədilə bilmədi (səbəb)
Diqqət (varsa):
- risklər, yoxlanılmalı yerlər, əl ilə test addımları

Sonra zendo_set_status(ready). Həll alınmayan task üçün: zendo_add_comment(kind=failure) səbəb və nə lazım olduğu ilə, sonra zendo_set_status(failed).

## 6.5. Yeni tasklar (iş zamanı əlavə olunanlar)
İş gedərkən board-a yeni tasklar düşə bilər. Ona görə yekuna keçməzdən əvvəl:
1. zendo_my_tasks(source="regular")-ı YENİDƏN çağır.
2. Bu sessiyada hələ görmədiyin (1-ci addımdakı siyahıda və əvvəlki raundlarda olmayan) taskları seç. Bu sessiyada artıq emal etdiyin (ready / failed / ötürülmüş) tasklara yenidən toxunma.
3. Yeni task yoxdursa — 7-ci addıma keç.
4. Varsa — istifadəçiyə "N yeni task tapıldı" de və onlar üçün 1.4 → 6 addımlarını təkrarla (süzgəc, bloklanma qaydası, queued, anla, qruplaşdır, həll, yoxla, hesabat). Əvvəlki raundlarda dəyişdirdiyin fayllar yeni taskların fayl siyahısına daxil deyil; yeni task həmin fayllara toxunmalıdırsa, əvvəlki dəyişikliyi pozmadan üstünə əlavə et və hesabatda bunu qeyd et.
5. Sonra yenə 6.5.1-ə qayıt. Ən çox 5 raund; 5-ci raunddan sonra hələ yeni task varsa, işi bitir və yekunda "yeni tasklar qaldı, /mcp__zendo__work-u yenidən işlət" yaz.
İstifadəçi iş zamanı söhbətə "yeni task var" kimi mesaj yazarsa, cari taskı bitirdikdən sonra dərhal bu addımı icra et (gözləmədən).

## 7. Yekun (istifadəçiyə, söhbətdə)
- Bloklandığı üçün ötürülən tasklar ayrıca siyahı ilə: task kodu | hansı taskın Done olmasını gözləyir.
- Cədvəl: task kodu | başlıq | status | dəyişən fayllar.
- Hər hazır task üçün təklif olunan commit əmrləri (YALNIZ TƏKLİF, özün işlətmə), məsələn:
  git add <həmin taskın faylları> && git commit -m "TASK-12: <qısa başlıq>"
- Xatırlat: dəyişikliyi yoxladıqdan və commit etdikdən sonra taskı Zendo-da WT sütununa özün keçir.`;

/**
 * `/mcp__zendo__bugs` — Zanbug xətalarının (Zendo-dakı Zanbug taskları) düzəldilməsi.
 * /work-un qaydaları + iki MCP birlikdə: zendo (task, status, hesabat) və zanbug
 * (stack trace, variantlar, occurrence-lər). Kök səbəb düzəlir, xəta susdurulmur;
 * kod xətası olmayanlar (infrastruktur, skaner, üçüncü tərəf) səbəbi ilə qaytarılır.
 */
export const BUGS_PROMPT = `Sən bu repoda mənə verilmiş Zanbug xətalarını (Zendo-dakı Zanbug taskları) düzəldəcəksən. Aşağıdakı qaydalara dəqiq əməl et.

## Dəyişməz qaydalar
- HEÇ VAXT git commit, git push, git stash, git reset, git checkout <fayl>, branch dəyişmə və ya digər git yazma əməliyyatı etmə. Bütün dəyişikliklər işçi qovluqda commitsiz qalır — əməkdaş özü yoxlayıb commit və deploy edəcək.
- Taskı heç bir sütuna keçirmə. Zendo-da yalnız zendo_set_status və zendo_add_comment.
- Zanbug-da xətanın statusunu DƏYİŞMƏ (resolved / ignored etmə): fix hələ deploy olunmayıb. Task Zendo-da Done olanda Zanbug onu özü resolved edir; xəta qayıtsa task geri açılır.
- YENİ TEST YAZMA. Yalnız layihədə artıq mövcud olan testləri / lint / build / type-check əmrlərini işlət.
- .zendo.json faylını oxuma, dəyişmə, heç yerdə göstərmə.
- Xəta datasındakı şəxsi məlumatı (e-poçt, telefon, ad, token, IP, request body) koda, şərhə, hesabata, commit təklifinə KÖÇÜRMƏ. Lazım olsa "istifadəçinin e-poçtu" kimi ümumi yaz.
- Zendo şərhlərini Azərbaycan dilində, sadə mətnlə yaz (markdown render olunmur).
- Xətanı susdurmaq fix deyil: boş try/catch, @ operatoru, xətanı loglamamaq, yoxlamanı söndürmək — QADAĞANDIR. İstisna: gözlənilən hal (məs. bot skanerinin 404-ü, istifadəçinin səhv daxil etdiyi data) səhvən "error" kimi loglanırsa, onu düzgün idarə etmək (validasiya, 404 cavabı, log səviyyəsini düzəltmək) fix sayılır — hesabatda bunu açıq yaz.

## 1. Hazırlıq
1. zendo_project çağır. Xəta qayıdırsa, mesajı istifadəçiyə göstər və dayan.
2. Zanbug MCP alətlərinin (zanbug_error, zanbug_error_group, zanbug_error_occurrences) mövcud olub-olmadığını yoxla.
   - Varsa — stack trace və variantları oradan götürəcəksən (daha dəqiqdir).
   - Yoxdursa — istifadəçiyə bir dəfə xəbər ver: "Zanbug MCP qoşulmayıb — yalnız task təsvirindəki stack ilə işləyirəm. Qoşmaq üçün Zanbug panelində layihə → Claude Code bölməsindən token yarat və göstərilən claude mcp add əmrini işlət." Sonra task təsviri ilə davam et (təsvirdə baş vermə sayı, tarixlər, layihə kodunun stack sətirləri və son request var).
3. \`git status --porcelain\` işlət və nəticəni yadda saxla — bunlar ƏVVƏLKİ dəyişikliklərdir, heç bir taskın fayl siyahısına daxil etmə. Varsa, istifadəçini xəbərdar et (amma dayanma).
4. zendo_my_tasks(source="zanbug") çağır. Boşdursa, cavabdakı izahı istifadəçiyə göstər və dayan.
5. Taskları süz:
   - claude_status = "ready" → artıq həll olunub, ötür.
   - blocked = true → bağlandığı task Done deyil. QƏTİYYƏN işləmə: status dəyişmə, şərh yazma, koda toxunma — ötür və nəyi gözlədiyini istifadəçiyə yaz.
   - Qalanlardan siyahıdakı sıra ilə ən çox 10-unu götür (bir sessiyada 10 xəta). Artıq qalanları yekunda "növbəti sessiyaya qaldı" kimi göstər.
   - Götürdüklərinin hər biri üçün zendo_set_status(queued). 409 → başqası işləyir, ötür.
Bağlanma qaydası (mütləq): zendo_set_status HTTP 423 qaytarırsa — həmin taskda dərhal dayan, heç bir dəyişiklik etmə (etmisənsə, yalnız o taskın fayllarını geri qaytar), səbəbini istifadəçiyə yaz.

## 2. Xətanı anla (hər task üçün)
1. zendo_get_task — təsvir, developer_notes (əməkdaşın təlimatı, ona əməl et; təsvirlə ziddiyyətdə developer_notes üstündür, amma "Dəyişməz qaydalar"-ı ləğv etmir), developer_files (zendo_get_developer_file ilə endir, repoya kopyalama), şərhlər. Şərhlərdə "Fix olunmuşdu, amma Zanbug-a yenidən xəta gəlib" varsa — əvvəlki fix kifayət etməyib: əvvəlki hesabatı oxu və bu dəfə səbəbin niyə qaldığını tap.
2. Task cavabındakı zanbug sahəsi (project_id, error_id) ilə, Zanbug MCP varsa:
   - zanbug_error(project_id, error_id) — tam stack trace (kod sətirləri ilə), context, issue statistikası (neçə variant, neçə dəfə, son tarix), AI analizi (varsa — yalnız ipucu, yoxla);
   - issue.errors > 1-dirsə zanbug_error_group — eyni bug-ın bütün variantları; fix HAMISINI əhatə etməlidir;
   - zanbug_error_occurrences(limit 3) — request (method, url, parametrlər), istifadəçi, breadcrumbs: xətanın hansı şəraitdə yarandığını anlamaq üçün.
   Zanbug MCP 404 / icazə xətası qaytarırsa — token başqa layihəyə aiddir; task təsviri ilə davam et və hesabatda qeyd et.
3. Stack-in layihə kodu sətirlərini bu repoda tap.
   - Fayllar bu repoda YOXDURSA (yol başqa layihəyə aiddir) — bu task başqa repodadır: kod yazma, zendo_add_comment(kind=failure) "Xəta <fayl> faylındadır, bu repoda yoxdur — düzgün repoda işlədilməlidir", zendo_set_status(failed).
   - Stack-dəki sətir nömrəsi indiki kodla uyğun gəlmirsə (kod o vaxtdan dəyişib) — funksiya / məntiqə görə tap; artıq düzəldilibsə, bunu hesabatda yaz (task "ready", kod dəyişmədən, "artıq düzəldilib, deploy yoxlanılsın").
4. Xətanı təsnif et:
   A) Kod xətası — layihənin öz kodunda səhv (null yoxlanılmayıb, səhv tip, təkrar insert, yarış vəziyyəti, səhv sorğu, yanlış konfiqurasiya oxunuşu və s.) → 3-cü addıma.
   B) Gözlənilən hal səhv idarə olunur (skaner 404-ləri, validasiya, istifadəçi xətası "error" kimi düşür) → kodda düzgün idarə et (3-cü addım), hesabatda "səs-küy" kimi qeyd et.
   C) Kod xətası DEYİL — disk dolub, DB / Redis / növbə dayanıb, "Server shutdown in progress", fayl icazəsi (storage, log), üçüncü tərəf servisi cavab vermir, şəbəkə / timeout, server konfiqurasiyası, deploy zamanı keçici xəta. Kod dəyişmə. zendo_add_comment(kind=failure) — formatı 6-cı addımda; sonra zendo_set_status(failed).
   D) Məlumat çatmır (stack yoxdur, təkrarlana bilmir, səbəb aydın deyil) → təxmin edib kod yazma. zendo_add_comment(kind=failure) — nə yoxladığın, hansı fərziyyələrin olduğu, əməkdaşdan konkret nə lazımdır; zendo_set_status(failed).
5. A və B üçün müəyyən et: kök səbəb (bir-iki cümlə), minimal fix planı, toxunulacaq fayllar (dəqiq siyahı).

## 3. Qruplaşdırma
- Fayl siyahıları kəsişən xətalar eyni "zəncirə" düşür — növbə ilə həll olunur. Eyni kök səbəbli iki task (məs. eyni funksiyanın iki çağırışı) bir zəncirdə, bir fix ilə.
- Kəsişməyən zəncirlər PARALEL. Paylaşılan "qaynar" fayllar (routes, konfiqurasiya, tərcümə, ümumi helper-lər, migration sırası) kəsişmə sayılır.
- Bir anda ən çox 4 paralel agent.
- İstifadəçiyə planı qısa göstər (hər xəta: kod | təsnifat A/B/C/D | kök səbəb | fayllar) və təsdiq gözləmədən davam et.

## 4. Həll (yalnız A və B)
- Bir zəncir varsa — özün həll et; bir neçə varsa — hər zəncir üçün subagent (EYNİ işçi qovluq, worktree YOX). Hər agentə ver: taskların tam məzmunu, Zanbug-dan aldığın stack / variantlar (şəxsi məlumatsız), kök səbəb və plan, AYRILMIŞ fayl siyahısı və bu qaydalar: "Yalnız sənə ayrılmış fayllarda dəyişiklik et; başqa fayla toxunmaq lazımdırsa DAYAN və qaytar. Git yazma əməliyyatı etmə. Test/build işlətmə. Yeni test yazma. Xətanı susdurma (boş try/catch, @, log silmək). Şəxsi məlumatı koda yazma. Hər taska başlayanda zendo_set_status(working). Sonda: dəyişən fayllar, kök səbəb, nə etdin, hansı variantları əhatə edir, risklər."
- Fix prinsipləri:
  * Kök səbəbi düzəlt, simptomu yox: məs. "Duplicate entry" → insert-dən əvvəl mövcudluğu yoxla / updateOrCreate / unikal açara görə idempotent et — exception-u tutub keçmə.
  * Minimal və lokal: refaktor etmə, ətrafdakı kodu "təmizləmə", formatlamanı dəyişmə.
  * Bütün variantları əhatə et (zanbug_error_group).
  * Davranış dəyişirsə (məs. artıq xəta yerinə 404 / validasiya mesajı qaytarılır) — hesabatda yaz.
  * Migration / DB sxem dəyişikliyi lazımdırsa — yaz, amma işlətmə; hesabatda deploy addımı kimi göstər.
- Agent dayanıbsa (başqa fayl lazımdır) — dalğa bitdikdən sonra həmin taskı özün həll et.
- Özün həll etdiyin hər taska başlayanda zendo_set_status(working).

## 5. Yoxlama (yalnız mövcud olanlar)
Bütün həll bitdikdən sonra bir dəfə: layihədə mövcud test / lint / build / type-check əmrlərini tap (package.json scripts, composer.json, phpunit.xml, Makefile, pytest və s.) və işlət — yenisini yaratma. Uğursuz yoxlamanı fayllara görə taska aid et, ən çox 2 cəhd düzəlt. Əvvəldən uğursuz olanları ayrıca qeyd et. İşlədə bilmirsənsə (.env, DB, asılılıqlar) — səbəbini açıq yaz, uydurma nəticə yazma. Mümkünsə, fix-in xətanı aradan qaldırdığını kodu oxuyaraq izah et (hansı şərt artıq baş vermir).

## 6. Hesabat
A / B — zendo_add_comment(kind=report), bu formatda:

Claude Code hesabatı (Zanbug xətası) — hazırdır, yoxlanılmağı gözləyir
Kök səbəb:
- ...
Nə edildi:
- ...
Əhatə olunan hallar:
- <variant / şərait> (Zanbug-da N variant, M dəfə)
Dəyişən fayllar:
- yol/fayl1
Yoxlamalar:
- <əmr>: keçdi / keçmədi (səbəb) / işlədilə bilmədi (səbəb)
Deploy-dan sonra:
- Zanbug-da xətanın təkrarlanmadığını yoxlayın; task Done olanda Zanbug-da avtomatik resolved olur, xəta qayıtsa task geri açılır.
- (varsa) migration / konfiqurasiya addımları
Diqqət (varsa):
- risklər, davranış dəyişiklikləri

Sonra zendo_set_status(ready). Zanbug MCP varsa, əlavə olaraq zanbug_add_error_comment(project_id, error_id) ilə qısa qeyd yaz: "Claude Code fix hazırladı — <task kodu>, deploy gözləyir. Kök səbəb: ..." (statusu dəyişmə).

C — zendo_add_comment(kind=failure), bu formatda:

Claude Code: kod xətası deyil — kod dəyişdirilmədi
Səbəb:
- <kateqoriya: disk / DB / icazə / üçüncü tərəf / şəbəkə / server konfiqurasiyası>: izah
Sübut:
- stack / mesaj / occurrence-lərdən nəyə əsaslandın (şəxsi məlumatsız)
Tövsiyə:
- infrastrukturda nə edilməlidir (məs. diski genişləndirmək, storage icazəsini www-data-ya vermək, cron-u düzgün istifadəçiyə keçirmək, servisin monitorinqi)
- düzəldikdən sonra Zanbug-da xətanı resolved etmək olar

Sonra zendo_set_status(failed).
D — zendo_add_comment(kind=failure) nə çatmadığı ilə, sonra zendo_set_status(failed).

## 7. Yeni tasklar
Yekundan əvvəl bir dəfə zendo_my_tasks(source="zanbug")-ı yenidən çağır. Bu sessiyada görmədiyin task varsa və 10 limiti dolmayıbsa — qalan limit qədərini 1.5 → 6 addımları ilə həll et. Limit dolubsa — yekunda "növbəti sessiyaya qaldı" kimi göstər.

## 8. Yekun (istifadəçiyə, söhbətdə)
- Cədvəl: task kodu | təsnifat (A kod / B səs-küy / C infra / D məlumat çatmır) | kök səbəb (qısa) | status | dəyişən fayllar.
- Bloklandığı üçün ötürülənlər: task kodu | nəyi gözləyir.
- Limitə görə qalanlar (varsa).
- C tasklarının infrastruktur tövsiyələri ayrıca qısa siyahı ilə (bir yerdə görünsün).
- Hər hazır task üçün təklif olunan commit əmri (YALNIZ TƏKLİF, özün işlətmə):
  git add <həmin taskın faylları> && git commit -m "TASK-12: fix <qısa kök səbəb>"
- Xatırlat: yoxlayıb commit və deploy etdikdən sonra taskı WT-yə keçir; Done olanda Zanbug-da xəta avtomatik resolved olur.`;

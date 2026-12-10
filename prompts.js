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
3. zendo_my_tasks çağır. Boşdursa, cavabdakı izahı istifadəçiyə göstər və dayan.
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
1. zendo_my_tasks-ı YENİDƏN çağır.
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

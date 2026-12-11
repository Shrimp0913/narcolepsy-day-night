/* 发作性睡病 · 昼夜百叶窗版交互 v2
 * 白天：纸底 + 圆粒子贴图（particle-*.png，柠檬黄/亮橙/玫红/西瓜红/牛油果绿/雾蓝随机），
 *   底部上缩避开百叶窗降下后的白缝。
 * 顶部半藏一扇真百叶窗（白色叶片 + 梯绳 + 下梁 + 拉绳圆环，绳轻晃）：
 *   点拉环 → 弹性降下（白天粒子渐隐）→ 白叶 3D 转出去（linear 匀角速）：
 *   绕上边缘向后上翻没 → 隐身段换装（night-color 类：变黑 + 轴心移下边缘）
 *   → 黑叶绕下边缘朝前上掀出归位（与翻没方向相反，往上翻回来）
 *   → 每条黑叶放大吞满面板区（底部白缝保持白色）→ 夜幕在叶片下渐显全黑后
 *   叶片瞬间退场（接力交接恒黑）→ 星星渐渐浮现（拉环全程挂在白缝里不消失）。
 * 夜里点拉环完全镜像：星星渐隐 → 黑幕下叶片点亮 → 夜幕退场（恒黑）→ 黑叶缩回 →
 *   整圈翻回白叶 → 百叶窗升走 → 白天圆形粒子浮现。
 * 所有粒子/星星/微尘都是独立 png 贴图，颜色随机（tools/make_stars.py 生成夜图）。
 */
(function () {
  "use strict";

  /* ---------- 工具 ---------- */
  const $ = (id) => document.getElementById(id);
  const rand = (a, b) => a + Math.random() * (b - a);
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  const ITEMS = STORIES.concat(LEAVES);
  /* 白天场景：从 day-data.js 按 id 一一挂到条目上（it.day）。
   * 同一颗粒子：白天点开看 it.day（日常），黑夜点开看条目本身（真实故事）。 */
  const DAY_SCENES = window.DAY_SCENES || {};
  ITEMS.forEach((it) => { if (DAY_SCENES[it.id]) it.day = DAY_SCENES[it.id]; });
  /* 白天：圆粒子贴图（2026-11-10 用户第二次截图配色，6 色随机：
   * 柠檬黄/亮橙黄/玫红/西瓜红/牛油果绿/雾蓝） */
  const DAY_COLORS = [
    { key: "lemon",    css: "#F8E473" },
    { key: "sunpop",   css: "#FFB40F" },
    { key: "bubble",   css: "#E41E71" },
    { key: "melon",    css: "#F15961" },
    { key: "avocado",  css: "#A7B408" },
    { key: "breezy",   css: "#96C1DD" }
  ];
  /* 黑夜：五色五角星贴图（star-*.png，tools/make_stars.py 生成，深色在黑底看不见，全浅色） */
  const NIGHT_STARS = [
    { key: "eggshell", css: "#F7F3E3" },
    { key: "ice",      css: "#BFE0F2" },
    { key: "mist",     css: "#9FB8D8" },
    { key: "white",    css: "#FFFFFF" },
    { key: "sky",      css: "#8FC7DE" }
  ];
  /* 黑夜微尘小圆点贴图（night-dust-*.png） */
  const NIGHT_DUST = ["dust-1", "dust-2"];

  /* ---------- 浮窗（DOM 逻辑独立于 canvas，jsdom 可测） ---------- */
  const modal = $("modal");
  const card = document.querySelector(".story-card");
  let modalOpen = false;
  /* 换幕动画进行中标记（声明上移：人物心里话弹窗在守卫前也要判它，jsdom 可测） */
  let blindBusy = false;
  /* 昼夜内容分流：day=粒子（日常场景）/ night=星星（真实故事）。
   * 声明在浮窗区（canvas 守卫之前），jsdom 无 canvas 时测试也能切换 */
  let mode = "day";
  window.__setMode = (m) => { mode = m; }; /* 测试注入用 */
  /* 触摸屏适配（2026-11-13 用户需求）：hover:none/无鼠标的触摸设备。
   * 交互模型与鼠标不同——①手指按住滑动=鼠标 hover（标题实时跟随）；
   * ②松手时手指下方的粒子标题「锁定」持续存在（pinned）；③再按同一粒子
   * =打开弹窗，按其他地方=取消锁定；④直接 tap 粒子=先显示标题，再按才打开。
   * 拉环/人物的悬停变色在触摸模式下整体关闭（CSS @media (hover:hover) 包裹），
   * tap 直接触发交互。
   * TOUCH/pinned 声明上移：jsdom 无 canvas 会在下方提前 return（只跑浮窗逻辑），
   * openStory/openWhisper 也引用 pinned——声明必须在所有 return 之前（同 blindBusy） */
  const TOUCH =
    (window.matchMedia && matchMedia("(hover: none), (pointer: coarse)").matches) ||
    "ontouchstart" in window;
  let pinned = null; /* 触摸：松手后锁定的粒子（标题持续存在，直至打开/按其他处） */
  /* 触摸「再按打开」的待办槽（2026-11-13）：pointerdown 只记录不真开——
   * 同步 openStory 会让弹窗遮罩在 touchEnd 合成 click 前全屏就位，click 的
   * target 命中 modal-mask（data-close）→ 弹窗闪开即被关（探针偶发失败的元凶）。
   * 真正打开放在 tap 合成的 click 事件里：那时弹窗未开，hit test 稳定命中画布，
   * click 打开后不再有后续手势事件，弹窗稳定保持 */
  let touchOpenPending = null;
  if (TOUCH) document.body.classList.add("touch");

  /* 窄屏粒子分页（2026-12-07 用户需求）：手机宽度下 52 个内容粒子一屏太密。
   * 窄屏(max-width:700px)时随机均分两页（各 26），只渲染/捕获当前页；
   * 右下角页码控件点击切换——当前画布渐隐 → 换集合 → 渐显（复用画布
   * 自带的 opacity transition，与换幕同款动画）。
   * 分配按 item.id 一次随机定型存 pageById：换幕/切页/resize 重撒都不改变
   * 粒子所在页——第 1 页白天粒子对应第 1 页星星，昼夜一一对应不变。
   * 宽屏（桌面）不分页全显示，行为与旧版完全一致。
   * 声明上移到守卫前（同 pinned：防 jsdom 无 canvas 提前 return 的 TDZ） */
  const NARROW_MQ = (window.matchMedia && matchMedia("(max-width: 700px)")) || null;
  let curPage = 0;            /* 当前显示页 0|1（仅窄屏生效） */
  let pageBusy = false;       /* 切页动画进行中：禁换幕/重复切页 */
  const pageById = new Map(); /* item.id → 0|1，加载时随机均分一次定型 */

  /* ---------- 科普浮窗（2026-12-11 用户需求）：标题右侧问号按钮点开 ----------
   * 复用故事弹窗（openStory/story-card 全套样式与动画）：item 无 day 字段
   * （昼夜都走真实内容分支）、无 person/sub（落款自动隐藏）、
   * 用户定稿：不写引用来源（openStory 对无来源条目隐藏来源区）。
   * 口径与 whispers.js 科学短句一致 */
  const INFO_ITEM = {
    id: "info-about",
    title: "发作性睡病是什么？",
    body: [
      "发作性睡病（Narcolepsy）是一种罕见的慢性神经系统疾病：大脑稳不住「睡与醒」的界限，做梦阶段的那段睡眠（REM）失控，闯进了白天。它不是熬夜后的累，也不是懒——就算前一晚睡满一整夜，白天扛不住的困意照样会来。",
      "它有五种主要症状：白天过度嗜睡（100% 的病友都有）、猝倒、睡眠瘫痪、幻觉、夜间睡眠紊乱——不是每个人都凑齐全五种。其中猝倒最吓人：情绪一激动，大笑、生气、惊喜，膝盖就软了，轻则眼皮下垂，重则当场瘫倒——但人自始至终完全清醒，只是身体软了。",
      "多数人在七八岁到二十多岁之间起病，中国病友起病更早、高发在 10 岁之前。因为随时可能睡着——上课、吃饭、聊天、走路都可能突然入睡——上课听不完一节课、考试写不完一张卷子成了常态；夜里又多梦、反复醒，越睡不好白天越困。比症状更磨人的是误解：68% 的病友说，身边的人根本不认为他们患有疾病。「爱睡觉」普通到让人意识不到是病，所以它总被当成懒。",
      "中国约有 70 万病友，确诊的不到 5000 人；从发病到确诊平均要等 15 年，诊断率和治疗率都不足 1%。它会陪伴终身，目前无法根治，但规律作息、按时用药、安排好白天的小睡，症状通常能明显改善——控制好之后，多数病友可以正常上学、工作、生活。"
    ]
  };

  function openStory(item, origin) {
    pinned = null; /* 弹窗打开=交互完成：触摸锁定的标题一并撤掉 */
    touchOpenPending = null;
    const dayMode = mode === "day" && !!item.day;
    const d = dayMode ? item.day : item;

    $("story-title").textContent = d.title;
    const personEl = $("story-person");
    if (dayMode) {
      /* 白天：日常没有出处和落款（2026-11-12 用户定稿：小纸条/小树叶标识全站移除，
       * 所有条目一律视为完整的正常故事，无 person 兜底文案） */
      personEl.hidden = true;
      personEl.textContent = "";
    } else {
      const p = item.person || item.sub || "";
      personEl.hidden = !p;
      personEl.textContent = p;
    }

    $("story-note").hidden = dayMode || !item.note;
    if (!dayMode && item.note) $("story-note").textContent = item.note;

    $("story-body").innerHTML = (dayMode ? d.body : item.body).map((p) => "<p>" + esc(p) + "</p>").join("");

    /* 来源：白天场景是虚构的日常，无出处可挂；真实故事才显示（单 source 或 sources 数组统一渲染）。
     * 2026-12-11 科普条目无来源 → 整个来源区隐藏（否则残留孤零零的「来源」标签） */
    const srcEl = $("story-source");
    if (dayMode) {
      srcEl.hidden = true;
      srcEl.innerHTML = "";
    } else {
      const list = item.sources || (item.source ? [item.source] : []);
      srcEl.hidden = list.length === 0;
      srcEl.innerHTML =
        '<span class="src-label">来源</span>' +
        list.map((s) =>
          '<a href="' + esc(s.url) + '" target="_blank" rel="noopener">' +
          esc(s.media) + "（" + esc(s.year) + "年）</a>"
        ).join("") +
        (item.sourceExtra ? '<span class="src-extra">' + esc(item.sourceExtra) + "</span>" : "");
    }

    /* 开合动画（ease-out 无回弹，2026-11-11 定稿）：详情页从悬停标题中心
     * 放大打开（origin 由 JS 动态设置） */
    if (origin && card) {
      const cr = card.getBoundingClientRect();
      card.style.transformOrigin =
        Math.round(origin.x - cr.left) + "px " + Math.round(origin.y - cr.top) + "px";
    } else if (card) {
      card.style.transformOrigin = "center";
    }

    /* 每次打开从顶部开始读（滚动容器已从 story-card 移到 story-scroll） */
    const sc = $("story-scroll");
    if (sc) sc.scrollTop = 0;

    modal.hidden = false;
    modalOpen = true;
    tf.classList.remove("show");
    requestAnimationFrame(() => requestAnimationFrame(() => modal.classList.add("open")));
  }

  function closeModal() {
    if (!modalOpen) return;
    modalOpen = false;
    modal.classList.remove("open");
    setTimeout(() => { modal.hidden = true; }, 540);
  }

  modal.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeModal();
  });
  window.__openStory = openStory; /* 测试注入用 */
  window.__closeStory = closeModal;
  window.__pinned = () => (pinned ? pinned.item.id : null); /* 测试注入用：触摸锁定粒子 id */
  window.__sel = () => (anchor ? anchor.item.id : null);   /* 测试注入用：当前悬停锚点 id */

  /* ---------- 问号按钮 → 科普浮窗（2026-12-11 用户需求） ----------
   * 复用 openStory/story-card 全套样式动画（origin=按钮中心，弹窗从按钮方向
   * 放大打开）。底栏昼夜恒在：问号昼夜都可点；换幕期间不响应（画面切换中
   * 不叠弹窗）。心里话拦截层与故事遮罩天然挡住它，无需额外互斥 */
  const infoBtn = $("info-btn");
  function openInfo() {
    const r = infoBtn.getBoundingClientRect();
    openStory(INFO_ITEM, { x: r.left + r.width / 2, y: r.top + r.height / 2 });
  }
  if (infoBtn) infoBtn.addEventListener("click", () => {
    if (blindBusy) return;
    openInfo();
  });
  window.__openInfo = openInfo; /* 测试注入用 */

  /* ---------- 百叶窗 DOM（叶片+梯绳；纯 DOM 操作，供守卫前的首次 buildBlind 使用） ---------- */
  const blind = $("blind");
  const blindPanel = document.querySelector(".blind-panel");
  const pullBtn = $("pull");
  /* 梯绳跟随状态（ropeSync 用）：前段绳↔圆点探针配对，buildBlind 重建后刷新 */
  let ropeParts = null;
  let ropeDirty = false; /* 动画期间写过 transform → 撤类后需清 transform 复位 */
  /* 叶片几何常量（须在首次 buildBlind() 调用前声明，下方会直接执行该调用） */
  const SLAT_H = 24, SLAT_GAP = 5, DOT_Y = SLAT_H / 2; /* DOT_Y=前段绳基准高：叶上缘→穿孔圆点 */

  /* ---------- 粒子系统（昼夜共享同一批锚点） ---------- */
  const canvas = $("canopy");            /* 白天画布 */
  const nightCanvas = $("canopy-night"); /* 黑夜画布 */
  const figDay = $("figure-day");        /* 左下角剪影：白天端坐 */
  const figNight = $("figure-night");    /* 左下角剪影：黑夜趴睡（白） */
  const figZzz = $("figure-zzz");        /* Zzz 符号：贴趴睡右上角，与趴睡同层同呼吸 */
  const ctx = canvas.getContext && canvas.getContext("2d");
  const ctxN = nightCanvas.getContext && nightCanvas.getContext("2d");
  const tf = $("title-float");
  const tfTitle = $("tf-title");
  const tfSub = $("tf-sub");

  /* ---------- 人物心里话弹窗（点击剪影随机一句；DOM 逻辑独立于 canvas，jsdom 可测） ----------
   * 昼夜统一：点白天端坐/黑夜趴睡都弹同一条句子库（whispers.js 三板块全部句子）。
   * 弹窗悬在人物右上角、尖角（左下）指向人物；无遮罩不变暗，
   * 由全屏透明拦截层 #whisper-catch 禁掉拉环/粒子/星星的点击与悬停；
   * 点弹窗外任意处退出（2026-11-12 用户定稿：无叉），退出后可正常操作；
   * 弹窗开着时人物在拦截层之上可点=直接换另一条随机句子（弹窗不重播动画） */
  const whisper = $("whisper");
  const whisperCatch = $("whisper-catch");
  let whisperOpen = false;
  let lastWhisper = -1;

  function pickWhisper() {
    /* 随机一条，永远不与上一条重复（2026-11-12 用户定的规则） */
    let i;
    do { i = Math.floor(Math.random() * WHISPERS.length); }
    while (WHISPERS.length > 1 && i === lastWhisper);
    lastWhisper = i;
    whisper.querySelector(".whisper-text").textContent = WHISPERS[i];
  }

  function placeWhisper() {
    /* 定位：弹窗左下的尖角对准人物头部偏右处（昼夜人物同几何，按当前可见那张算）。
     * 悬停已无 transform（纯变色），rect 无污染，直接读 */
    const fig = document.body.classList.contains("night") ? figNight : figDay;
    const r = fig.getBoundingClientRect();
    /* 尖角中心距弹窗左缘 12px（CSS ::after left:12px 同值）；弹窗底缘离人物头顶留缝。
     * 夜晚趴睡人物矮，弹窗整体上移一点（2026-11-12 用户：夜里往上挪一点点） */
    const TIP = 12;
    const GAP = document.body.classList.contains("night") ? 28 : 12;
    const w = whisper.offsetWidth;
    const left = Math.min(Math.max(8, Math.round(r.left + r.width * 0.58) - TIP),
                          window.innerWidth - w - 8);
    whisper.style.left = left + "px";
    whisper.style.top = "auto";
    whisper.style.bottom = Math.round(window.innerHeight - r.top + GAP) + "px";
    /* 自适应限高（2026-12-11）：可用高度 = 人物头顶到屏顶留 8px。长句在窄屏
     * 折成多行时弹窗被限在这个高度内、内部滚动（滚动条已隐藏），永不顶出屏幕上缘 */
    whisper.style.maxHeight = Math.max(140, Math.round(r.top - GAP - 8)) + "px";
  }

  function openWhisper() {
    if (modalOpen) return;
    pinned = null; /* 心里话弹窗打开：触摸锁定的粒子标题一并撤掉 */
    touchOpenPending = null;
    /* 人物可按性由 CSS pointer-events 全权管理（figure-lock + 昼夜互斥）：
     * 能触发 click 就说明此刻允许弹（正向黑人物一出现即可按，不等 blindBusy 解除） */
    pickWhisper();
    if (whisperOpen) {
      placeWhisper(); /* 已开着：直接换句+按新句宽重定位，不重播弹出动画 */
      return;
    }
    whisper.hidden = false;
    whisperCatch.hidden = false;
    whisperOpen = true;
    document.body.classList.add("whisper-open"); /* CSS：人物提层可点=换句、悬停变色闸关闭 */
    tf.classList.remove("show");                 /* 悬停中的粒子小窗一并撤掉 */
    placeWhisper();
    /* 开启动画与故事弹窗同规则：双 rAF 确保初始态先渲染，再走 420ms ease-out */
    requestAnimationFrame(() => requestAnimationFrame(() => whisper.classList.add("show")));
  }

  function closeWhisper() {
    if (!whisperOpen) return;
    whisperOpen = false;
    document.body.classList.remove("whisper-open");
    whisper.classList.remove("show");
    whisperCatch.hidden = true;  /* 透明层无视觉：立即恢复全站交互 */
    setTimeout(() => { whisper.hidden = true; }, 460);
  }

  whisperCatch.addEventListener("click", closeWhisper);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeWhisper();
  });
  figDay.addEventListener("click", openWhisper);
  figNight.addEventListener("click", openWhisper);
  figZzz.addEventListener("click", openWhisper); /* Zzz 与人物视为同一个东西（2026-11-12 用户定稿） */
  window.__openWhisper = openWhisper;   /* 测试注入用 */
  window.__closeWhisper = closeWhisper;

  /* ---------- 底缝高度自适应（2026-12-11）：底栏小字折两行时整体抬高 ---------- */
  /* 实测 .foot-copy 内容高 + 上下 padding → 写入 --foot-h。
   * CSS --blind-h = calc(100vh - var(--foot-h, 12vh))，百叶窗/夜幕/人物/Zzz/
   * 页码位置全部引用该变量自动跟随；粒子区按 buildParticles 里重算的比例上缩。
   * 内容一行放得下时 = 12vh 的像素值（与 CSS 默认一致），比例原样不变 */
  function applyFootH() {
    const foot = document.querySelector(".blind-foot");
    const copy = foot && foot.querySelector(".foot-copy");
    if (!foot || !copy || !copy.offsetHeight) return; /* jsdom/未布局：CSS 默认 12vh 兜底 */
    const cs = window.getComputedStyle(foot);
    const need = Math.ceil(copy.offsetHeight +
      (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0));
    const baseline = Math.round(window.innerHeight * 0.12); /* 与 CSS 默认 12vh 对应 */
    document.documentElement.style.setProperty("--foot-h",
      Math.max(need, baseline) + "px");
  }
  window.__applyFootH = applyFootH; /* 测试注入用 */

  applyFootH(); /* 先定底缝高（小字折行 → --blind-h 联动），再生成叶片 */
  buildBlind(); /* 首次生成叶片+梯绳：纯 DOM，无 canvas 依赖（jsdom 也要跑） */
  if (!ctx || !ctxN) return; /* jsdom 等无 canvas 环境：只跑浮窗逻辑 */

  /* ---------- 窄屏分页：分配定型 + 窄屏类切换（见顶部 NARROW_MQ 声明注释） ---------- */
  (function initPages() {
    /* 洗牌后交替放入两页：52 条 → 每页精确 26 条，分配完全随机 */
    const ids = shuffle(ITEMS.map((it) => it.id));
    ids.forEach((id, i) => pageById.set(id, i % 2));
  })();
  /* 页过滤：装饰粒子（微尘/小圆点）与宽屏恒显示；窄屏只放行当前页的内容粒子 */
  function onCurPage(p) {
    if (p.deco || !NARROW_MQ.matches) return true;
    return pageById.get(p.item.id) === curPage;
  }
  function applyNarrow() {
    document.body.classList.toggle("narrow", NARROW_MQ.matches);
    clearPointer(); /* 宽窄切换瞬间锁定/悬停可能悬空：一律清掉最稳 */
    updatePagePips();
  }
  if (NARROW_MQ.addEventListener) NARROW_MQ.addEventListener("change", applyNarrow);
  else if (NARROW_MQ.addListener) NARROW_MQ.addListener(applyNarrow); /* 旧 Safari */

  const reducedMotion = window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* 物理参数 */
  const SPRING = 7.5;
  const DAMP = 5.2;
  const REPEL_R = 96;
  const REPEL_F = 1050;
  const MAX_DISPLACE_STORY = 44;
  const MAX_DISPLACE_DECO = 52;
  const ANCHOR_CAPTURE = 105;
  const ANCHOR_HOLD = 105;
  const SEL_EASE = 14;
  const AMP = reducedMotion ? 0 : 1.7;

  /* 百叶窗降下后底部白缝占比：CSS --blind-h = 100vh - --foot-h（底栏自适应），
   * 缝高随底栏折行动态变化 → buildParticles 时按面板实际高度重算，粒子区随之上缩 */
  let blindGapFrac = 0.12;

  /* ---------- 左下角剪影禁区：粒子不生成在图上，也不会被鼠标推进图里 ---------- */
  const FIG_BUF = 64; /* 图片几何外扩缓冲 ≥ 最大位移(52)+悬停放大余量 */
  let figZone = null;
  function measureFigure() {
    const r = figDay.getBoundingClientRect();
    /* jsdom/未布局（宽 0）：视为无禁区，不影响测试 */
    figZone = r.width > 20 ? {
      x0: r.left - FIG_BUF, y0: r.top - FIG_BUF,
      x1: r.right + FIG_BUF, y1: r.bottom + FIG_BUF
    } : null;
  }
  const inFigZone = (x, y) =>
    !!figZone && x > figZone.x0 && x < figZone.x1 && y > figZone.y0 && y < figZone.y1;

  /* ---------- 页码控件禁区（2026-12-11）：粒子不生成在页码后面/不被遮挡 ---------- */
  /* 同人物禁区模式：生成时避开 + 外扩缓冲覆盖悬停位移。仅窄屏显示（display:none → 无禁区） */
  const PIP_BUF = 80; /* 悬停位移(≤52)+粒子半径+四周留白 */
  let pipZone = null;
  function measurePips() {
    const el = document.getElementById("page-pips");
    if (!el) { pipZone = null; return; }
    const r = el.getBoundingClientRect();
    /* 宽屏 display:none 或未布局（宽 0）：视为无禁区 */
    pipZone = (r.width > 10 && r.height > 10) ? {
      x0: r.left - PIP_BUF, y0: r.top - PIP_BUF,
      x1: r.right + PIP_BUF, y1: r.bottom + PIP_BUF
    } : null;
  }
  const inPipZone = (x, y) =>
    !!pipZone && x > pipZone.x0 && x < pipZone.x1 && y > pipZone.y0 && y < pipZone.y1;

  let W = 0, H = 0, dpr = 1;
  let particles = [];
  let contentParts = [];
  let anchor = null;
  let sprites = {};       /* 全部贴图：白天 particle-*、黑夜 star-* 与 dust-*，key 区分 */
  const mouse = { x: -9999, y: -9999, active: false };
  let canvasRect = null;

  /* ---------- 贴图预加载：白天圆粒子 / 黑夜五角星 / 夜尘，全部独立 png ---------- */
  function loadSprites(cb) {
    const files = [];
    DAY_COLORS.forEach((c) =>
      files.push({ key: c.key, src: "assets/particle-" + c.key + ".png" }));
    NIGHT_STARS.forEach((s) =>
      files.push({ key: "star-" + s.key, src: "assets/star-" + s.key + ".png" }));
    NIGHT_DUST.forEach((k) =>
      files.push({ key: k, src: "assets/night-" + k + ".png" }));
    let left = files.length;
    files.forEach((f) => {
      const img = new Image();
      img.onload = () => {
        sprites[f.key] = img;
        if (--left === 0) cb();
      };
      img.onerror = () => { if (--left === 0) cb(); };
      img.src = f.src;
    });
  }

  /* ---------- 全屏撒点（底部上缩避开百叶窗白缝） ---------- */
  function makeAnchors(items) {
    const padL = W * 0.07, padR = W * 0.07;
    const padT = 84, padB = H * blindGapFrac + 34; /* 上缩：白缝里不放粒子 */
    const pts = [];
    for (let attempt = 0; attempt < 16 && pts.length < items.length; attempt++) {
      pts.length = 0;
      const md = 64 * Math.pow(0.9, attempt);
      for (let i = 0; i < 9000 && pts.length < items.length; i++) {
        const x = rand(padL, W - padR), y = rand(padT, H - padB);
        if (inFigZone(x, y)) continue; /* 左下角剪影禁区 */
        if (inPipZone(x, y)) continue; /* 右下角页码禁区（窄屏） */
        let ok = true;
        for (const p of pts) {
          if (Math.hypot(p.x - x, p.y - y) < md) { ok = false; break; }
        }
        if (ok) pts.push({ x, y });
      }
    }
    let guard = 24000;
    while (pts.length < items.length && guard-- > 0) {
      const x = rand(padL, W - padR), y = rand(padT, H - padB);
      if (inFigZone(x, y)) continue;
      if (inPipZone(x, y)) continue;
      let ok = true;
      for (const p of pts) {
        if (Math.hypot(p.x - x, p.y - y) < 44) { ok = false; break; }
      }
      if (ok) pts.push({ x, y });
    }
    return pts;
  }

  function buildParticles() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.clientWidth; H = canvas.clientHeight;
    for (const c of [canvas, nightCanvas]) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctxN.setTransform(dpr, 0, 0, dpr, 0, 0);
    measureFigure(); /* 剪影几何变了（resize），禁区随之更新 */
    measurePips();   /* 页码控件（仅窄屏显示）：禁区随之更新 */
    /* 底缝占比按面板实际高度重算：--foot-h 抬高（小字折行）→ 缝变宽 → 粒子更上缩 */
    blindGapFrac = Math.max(0, (H - blind.clientHeight) / H);

    particles = []; contentParts = [];

    const items = shuffle(ITEMS.slice());
    const pts = makeAnchors(items);
    const dayPool = shuffle(DAY_COLORS.concat(DAY_COLORS).concat(DAY_COLORS)
      .concat(DAY_COLORS).concat(DAY_COLORS).concat(DAY_COLORS).slice());
    const nightKeys = NIGHT_STARS.map((s) => s.key);
    const nightPool = shuffle(nightKeys.concat(nightKeys).concat(nightKeys)
      .concat(nightKeys).concat(nightKeys).concat(nightKeys).slice());
    items.forEach((item, i) => {
      const pt = pts[i] || { x: W / 2, y: H / 2 };
      /* 星星有大有小：基准随机缩放（白天圆 / 黑夜星各有一套基准，黑夜更醒目） */
      const isStory = item.kind === "story";
      const dayR = Math.round((isStory ? 13 : 10) * rand(0.82, 1.22) * 10) / 10;
      const nightR = Math.round((isStory ? 19 : 15) * rand(0.82, 1.22) * 10) / 10;
      const p = {
        item,
        r: Math.max(dayR, nightR),        /* 物理与间距用大者 */
        dayR, nightR,
        hx: pt.x, hy: pt.y, x: pt.x, y: pt.y, vx: 0, vy: 0,
        dayColor: dayPool[i % dayPool.length].key,
        nightColor: nightPool[i % nightPool.length],
        rot: rand(-0.5, 0.5),             /* 黑夜星的固定随机旋转 */
        phase: rand(0, Math.PI * 2),
        deco: false, selT: 0, selTarget: 0
      };
      particles.push(p); contentParts.push(p);
    });

    /* 装饰小粒子：白天小圆点 / 黑夜微尘，全屏铺满（同样避开底部缝区） */
    const decoN = Math.round(Math.min(170, Math.max(80, (W * H) / 6500)));
    let placed = 0, guard = 0;
    const decoTop = 66, decoBottom = H * blindGapFrac + 18;
    while (placed < decoN && guard++ < decoN * 40) {
      const x = rand(10, W - 10), y = rand(decoTop, H - decoBottom);
      if (inFigZone(x, y)) continue; /* 左下角剪影禁区 */
      if (inPipZone(x, y)) continue; /* 右下角页码禁区（窄屏） */
      const r = guard % 2 ? rand(2.6, 4.8) : rand(2.0, 3.0);
      let ok = true;
      for (const q of particles) {
        if (Math.hypot(q.hx - x, q.hy - y) < q.r + r + 4) { ok = false; break; }
      }
      if (!ok) continue;
      particles.push({
        item: null, r,
        dayR: r, nightR: r * 0.9,
        hx: x, hy: y, x, y, vx: 0, vy: 0,
        dayColor: DAY_COLORS[Math.floor(Math.random() * DAY_COLORS.length)].key,
        nightColor: NIGHT_DUST[guard % 2],
        rot: 0,
        phase: rand(0, Math.PI * 2),
        deco: true, selT: 0, selTarget: 0
      });
      placed++;
    }

    canvasRect = canvas.getBoundingClientRect();
  }

  /* ---------- 百叶窗叶片生成（按视口高度） ---------- */
  function buildBlind() {
    const h = blind.clientHeight || window.innerHeight * 0.88;
    /* 叶片必须正好铺满面板高度：最底一条的底缘贴住面板底缘 h。
     * 之前 floor((h-16)/31) 取整丢余数，叶片只铺到 h-24 左右——
     * 黑叶掀出后底部空一截，吞屏时黑色再往下扩，看起来像百叶窗又降了一点 */
    const slatH = SLAT_H, gap = SLAT_GAP;
    const n = Math.max(6, Math.round(h / (slatH + gap)));
    const step = (h - slatH) / (n - 1);
    let html = "";
    const dotY = DOT_Y; /* 穿孔圆点在叶身垂直中点：绳去除段的长度 = 圆点到下边缘 */
    for (let i = 0; i < n; i++) {
      const top = (i * step).toFixed(2);
      /* 探针×2：圆点探针（与穿孔同心）+ 下缘探针（叶底边），都随叶片旋转——
       * ropeSync 每帧读它们得圆点/下缘的实时投影位置 */
      html += '<div class="slat" style="top:' + top + 'px;height:' + slatH + 'px"><div class="slat-probe l"></div><div class="slat-probe r"></div><div class="slat-probe-b l"></div><div class="slat-probe-b r"></div></div>';
      /* 绳前段：本叶上缘（轴心）→ 圆点。DOM 在本叶之后 = 图层在叶片上面。
       * 静止时是 12px 竖线；叶片翻转期间 ropeSync 每帧把它重写为
       * 「轴心→圆点实时投影位置」的动线段——绳永远连着圆点 */
      html += '<div class="rope-seg front l" style="top:' + top + 'px;height:' + dotY + 'px"></div>';
      html += '<div class="rope-seg front r" style="top:' + top + 'px;height:' + dotY + 'px"></div>';
      if (i < n - 1) {
        /* 绳缝段：本叶下缘 → 下叶上缘，两叶之间常显；与下叶前段在轴心处
         * 首尾相接 → 绳连续。锚点在下叶轴心（固定端），翻转期间由 ropeSync
         * 把顶端实时重写为本叶下缘探针位置——叶翻起来下缘上升，缝里露出的
         * 绳跟着变长，永远连着上下两端 */
        const gt = (i * step + slatH).toFixed(2);
        const gh = (step - slatH).toFixed(2);
        html += '<div class="rope-seg gap l" style="top:' + gt + 'px;height:' + gh + 'px"></div>';
        html += '<div class="rope-seg gap r" style="top:' + gt + 'px;height:' + gh + 'px"></div>';
      }
      /* 圆点 → 本叶下缘：不画绳（去除段，长度=圆点到下边缘 12px）。
       * 这段去除与叶片状态无关——哪怕叶片翻走也始终是空的 */
    }
    html += '<div class="blind-rail"></div>';
    blindPanel.innerHTML = html;
    /* 吞屏高度（v8）：黑叶生长动画的 100% 帧 = scaleY(sy)——轴心在下边缘，
     * 底缘焊死在面板底线上，sy 盖住与上一条的缝（step/slatH）再 +1px 真重叠：
     * 精确临界值会在交界处留 0~0.3px 亚像素透底（面板底 dark 前是米白，
     * 混出灰色发丝线，像素验证实测 rgb 69~87 的横线）；+1px 后交界真重叠，
     * dark 前后都纯黑。顶端多出的 1px：最顶叶伸出面板顶（overflow visible、
     * 视口外），中部叶多盖进上一叶 1px——无感知差异 */
    const sy = Math.max(1, step / slatH) + 1 / slatH;
    blindPanel.style.setProperty("--swallow-sy", sy.toFixed(3));
    /* 收集绳段配对（ropeSync 翻转跟踪用；resize 重建后刷新）：
     * front = 前段绳↔圆点探针（锚段顶=叶轴心，向下延伸）；gap = 缝段绳↔上叶
     * 下缘探针（锚段底=下叶轴心，向上延伸）。基准几何取未变换时的实测 rect
     * （浮点，offsetTop/offsetHeight 会取整到整数造成 ~0.3px 瞄准偏差），
     * 存成面板相对坐标——面板在昼夜间会位移，每帧以当帧面板 rect 平移回视口 */
    ropeParts = [];
    const pr0 = blindPanel.getBoundingClientRect();
    const baseOf = (seg, useBottom) => {
      const r = seg.getBoundingClientRect();
      return {
        cx: r.left + r.width / 2 - pr0.left,
        anchor: (useBottom ? r.bottom : r.top) - pr0.top,
        h: r.height
      };
    };
    const fL = blindPanel.querySelectorAll(".rope-seg.front.l");
    const fR = blindPanel.querySelectorAll(".rope-seg.front.r");
    const pL = blindPanel.querySelectorAll(".slat-probe.l");
    const pR = blindPanel.querySelectorAll(".slat-probe.r");
    for (let i = 0; i < fL.length; i++) {
      ropeParts.push({ kind: "front", seg: fL[i], probe: pL[i], base: baseOf(fL[i], false) });
      ropeParts.push({ kind: "front", seg: fR[i], probe: pR[i], base: baseOf(fR[i], false) });
    }
    const gL = blindPanel.querySelectorAll(".rope-seg.gap.l");
    const gR = blindPanel.querySelectorAll(".rope-seg.gap.r");
    const bL = blindPanel.querySelectorAll(".slat-probe-b.l");
    const bR = blindPanel.querySelectorAll(".slat-probe-b.r");
    for (let i = 0; i < gL.length; i++) {
      ropeParts.push({ kind: "gap", seg: gL[i], probe: bL[i], base: baseOf(gL[i], true) });
      ropeParts.push({ kind: "gap", seg: gR[i], probe: bR[i], base: baseOf(gR[i], true) });
    }
  }

  /* ---------- 梯绳跟随（v6）：叶片「正竖着翻」，绳永远竖直、只随两端伸缩 ----------
   * 正交投影（面板无 perspective）：翻转只产生竖直压缩，轴心原位不动，
   * 圆点/叶下缘只沿竖直线移动（无左右偏移）——连接、显示、变化方式与 v5
   * 完全一致（三段式 + 实时跟随），只是绳不再倾斜：
   * 前段（轴心→圆点）：每帧读圆点探针投影 y，scaleY = 探针距轴心 / 基准高
   *   （圆点升向轴心绳变短，轴心原位不动）。
   * 缝段（上叶下缘→下叶上缘）：锚在下叶轴心（固定端，段底），每帧读上叶
   *   下缘探针投影 y，scaleY = 缝距 / 基准高（叶翻起来下缘上升缝变长）。
   * len 取 abs：θ 越过 90° 时 cos 变负（圆点/下缘投影越过轴心），绳自然缩没
   * 再反向伸出（scaleY 负会镜像绳，必须防）。θ=0 时两者都是恒等变换 */
  function ropeSync() {
    if (!ropeParts) return;
    const cir = blind.classList.contains("circling") || blind.classList.contains("circling-rev");
    if (!cir) {
      if (ropeDirty) { /* 动画类撤掉：清变换回到静态几何（避免残留中途姿态） */
        for (const p of ropeParts) p.seg.style.transform = "";
        ropeDirty = false;
      }
      return;
    }
    const rev = blind.classList.contains("circling-rev");
    /* 正向只在绳可见阶段跟（night-color 隐绳后停写）；反向全程跟——黑叶
     * 阶段虽看不见，但持续更新才能在揭绳瞬间（1470ms 换回白叶）姿态正确 */
    if (!rev && blind.classList.contains("night-color")) return;
    ropeDirty = true;
    const pr = blindPanel.getBoundingClientRect();
    for (const p of ropeParts) {
      const r = p.probe.getBoundingClientRect(); /* 探针投影位置：已是视口绝对坐标 */
      /* 锚点 = 段的固定端（前段=段顶/叶轴心；缝段=段底/下叶轴心）。
       * base 是采集时相对面板的浮点几何，配当帧面板 rect 平移回视口坐标。
       * 正交投影下探针 x ≡ 锚 x（同列、无透视偏移），只取竖直距离 */
      const ay = pr.top + p.base.anchor;
      const len = Math.abs(r.top + r.height / 2 - ay);
      p.seg.style.transform = "scaleY(" + (len / p.base.h).toFixed(4) + ")";
    }
  }

  /* ---------- 昼夜切换状态机 v3 ----------
   * 入夜：降下（白天圆粒子渐隐）→ 白叶整圈翻转变黑叶 → 黑叶匀速长到吞屏
   *   高度（缝的闭合=生长收尾段，全程一场动画）→ 与夜幕同色无缝交接
   *   → 星星浮现 → 拉环归位
   * 回白天：星星渐隐 → 夜幕交还黑叶 → 黑叶反放收拢翻回白叶
   *   → 百叶窗升走 → 白天圆粒子浮现（全程镜像，节奏对称） */
  const T_CIRCLE = 650;
  function toggleBlind() {
    if (blindBusy || pageBusy) return; /* pageBusy：切页动画正在改画布透明度，避免两套动画互抢 */
    blindBusy = true;
    clearPointer(); /* 粒子即将不可见：悬停锚点与标题浮层立即清空，交互全程失效 */
    if (whisperOpen) closeWhisper();  /* 防御：换幕强制收心里话（正常路径弹窗开着点不了拉环） */
    /* 换幕期间人物整体禁用（2026-11-12 用户定稿）：不能按、无悬停。
     * 解除时机：正向=黑人物浮现那一刻；反向=百叶窗完全翻上去+白天粒子出现（+1540） */
    document.body.classList.add("figure-lock");
    if (mode === "day") {
      /* ---- 入夜 ---- */
      blind.classList.add("lowered");            /* 1) 弹性降下 780ms */
      setTimeout(() => {
        canvas.style.opacity = "0";              /*    白天圆形粒子渐隐 700ms */
        figDay.style.opacity = "0";              /*    端坐剪影与粒子同刻渐隐（2026-11-12 用户定稿：
                                                    「黑人陪伴换幕」废弃——拉下百叶窗后他和粒子
                                                    同步消失，翻转期间不出现任何人物） */
        pips.style.opacity = "0";                /*    页码控件与粒子同刻渐隐（2026-12-11 用户定稿） */
      }, 110);
      setTimeout(() => {
        mode = "night";                          /*    画布切夜（星星暂不可见） */
        blind.classList.add("circling");         /* 2) 白叶匀速翻没→隐身→黑叶匀速掀回 650ms linear */
      }, 860);
      setTimeout(() => {
        /* 3) 隐身段换装（keyframes 36%~47% 为隐身窗：叶片高度 0 且 opacity 0，
         *    绝对时刻 860+[1094,1166]ms，取窗中 1130ms）：变黑 + 轴心移到下边缘。
         *    不写进 keyframes——background-color 逐帧动画会强制每帧 repaint，
         *    是翻转卡顿的根源之一；类切换只在不可见瞬间完成一次 */
        blind.classList.add("night-color");
      }, 1130);
      const tExp = 860 + T_CIRCLE + 40;
      setTimeout(() => {
        /* 3) 冻结黑叶姿态（v8：吞屏已并入生长动画——100% 帧即吞屏高度，
         *    缝在生长收尾段匀速闭合，这里只是停住 fill 姿态，无第二段过渡、
         *    无静止帧） */
        blind.classList.add("expanded");
      }, tExp);
      /* 4) dark：生长动画（860+650=1510ms）结束后 20ms 垫黑——缝已闭合，
       *    面板底色瞬变不可见（v8 已证安全，setTimeout 只会晚不会早）。
       *    夜幕 2026-11-11 起无过渡瞬时变黑（它的显隐全程被不透明叶片
       *    盖住，渐显是隐形等待）→ 垫黑后一帧即可揭幕 */
      const tDark = 860 + T_CIRCLE + 20;
      setTimeout(() => {
        blind.classList.add("dark");             /* 5) 夜幕瞬时垫黑（叶片不透明盖住，视觉不变） */
        document.body.classList.add("night");
        pullBtn.setAttribute("aria-label", "收起百叶窗");
      }, tDark);
      setTimeout(() => {
        blind.classList.add("slats-off");        /* 6) 垫黑后一帧即揭幕（tDark+20）：叶片退场
                                                    露出全黑夜幕（接力交接恒黑） */
      }, tDark + 20);
      setTimeout(() => {
        /* 7) 星星与白人从黑幕上完整浮现（2026-11-11 用户定稿）：起点与揭幕
         *    同一时刻——揭幕瞬间亮度为 0，660ms 渐显全程落在可见的黑幕上，
         *    一步不缺（旧版渐显在叶片背面进行被完全遮挡，揭幕时已半亮，
         *    看起来是「瞬间出现」）。速度不变，只是浮现开始得更早 */
        nightCanvas.style.opacity = "1";
        figNight.style.opacity = "1";            /*    趴睡白剪影与星星同步浮现 */
        figZzz.style.opacity = "1";              /*    Zzz 符号同层同步浮现 */
        pips.style.opacity = "1";                /*    百叶窗落定揭幕：页码与星星同刻浮现
                                                    （2026-12-11 用户定稿） */
        document.body.classList.remove("figure-lock"); /* 黑人物出现了：此刻起可按（昼张仍被 body.night 互斥禁） */
      }, tDark + 20);
      setTimeout(() => {
        blindBusy = false;                       /* 8) 落定（拉环全程恒在，无需归位步骤） */
      }, tDark + 20 + 660 + 100);
    } else {
      /* ---- 回白天（镜像，v9 2026-11-11 用户定稿「节奏对齐正向 + 去闪烁」）----
       * 核心顺序：星星/人物先在黑幕上完整渐隐（0~660ms，全程可见，和入夜
       * 渐显对称）→ 叶片回归（黑对黑隐形）→ 撤夜幕 → 反向翻回。
       * 正向「降下完→翻转起」隔 80ms；旧版反向「星星消失→反翻起」隔 ~145ms，
       * 中间还夹一次吞屏→基态的条纹闪跳（探针实测 720-805ms avg 16.7→31.6
       * 又跳回）——现在节奏对齐正向且零闪烁 */
      nightCanvas.style.opacity = "0";           /* 1) 星星渐隐 660ms，全程可见（夜幕垫底） */
      figNight.style.opacity = "0";              /*    趴睡白剪影与星星同步渐隐 */
      figZzz.style.opacity = "0";                /*    Zzz 符号同层同步渐隐 */
      pips.style.opacity = "0";                  /*    页码与星星同刻渐隐（2026-12-11 用户定稿） */
      document.body.classList.remove("night");
      pullBtn.setAttribute("aria-label", "拉下百叶窗");
      setTimeout(() => {
        /* 2) 渐隐结束（+10ms 余量）点亮黑叶：黑叶本就处于吞屏态盖满面板，
         *    点亮（opacity 0→1）落在夜幕黑上——黑对黑，collapse 的
         *    transition:none 让它一帧完成，画面零变化 */
        blind.classList.remove("slats-off");
        blind.classList.add("collapse");
      }, 670);
      setTimeout(() => {
        /* 3) 叶片已瞬时全不透明且吞屏缝闭合，此刻才撤夜幕（瞬时撤除全程
         *    藏在不透明叶片后）。铁律：撤 dark 必须晚于叶片完全不透明，
         *    否则纸底会从底下透出来（实测均亮骤升的「闪」） */
        blind.classList.remove("dark");
        blind.classList.remove("circling");
        blind.classList.remove("collapse");
        requestAnimationFrame(() => requestAnimationFrame(() => {
          /* 撤吞屏冻结必须与加反向动画同一帧：expanded 基态是缝隙全开的
           * 归位态，先撤再加会在反放起播前闪出米白条纹再跳回吞屏；同帧
           * 切换则动画首帧=100% 吞屏姿态=当前画面，无缝进入反放。
           * circling 同名动画重启铁律不变（先撤提交、再启全新反向） */
          blind.classList.remove("expanded");
          blind.classList.add("circling-rev");
          /* 反放起播=此帧，后续全部相对起播排程（免疫 rAF 抖动）：
           * 隐身窗=倒放 53%~64%（+344~+416ms）→ +377 居中换白；
           * +670 动画结束(650)+20 叶片升走；+730 白天画布恢复；
           * +1540 解锁（升走 780 + 90 余量） */
          setTimeout(() => blind.classList.remove("night-color"), 377);
          setTimeout(() => {
            blind.classList.remove("circling-rev"); /* 白叶就位（反向 fill=0% 白叶态） */
            blind.classList.remove("circling");     /* 正向类一并清掉：基态同为白叶无跳变；
                                                       否则正向 fill 会把黑叶态留到白天 */
            blind.classList.remove("lowered");      /* 百叶窗升走 780ms */
          }, 670);
          setTimeout(() => {
            mode = "day";                           /* 白天画布恢复绘制 */
            canvas.style.opacity = "1";             /* 白天圆形粒子浮现 700ms */
            figDay.style.opacity = "1";             /* 端坐剪影与粒子同刻浮现（2026-11-12 用户定稿：
                                                       与入夜对称——翻转期间无人物，随粒子一起回，
                                                       渐显前段被升走的叶片盖住，露出时已半亮） */
            pips.style.opacity = "1";               /* 页码与白天粒子同刻浮现（2026-12-11 用户定稿） */
          }, 730);
          setTimeout(() => {
            blindBusy = false;
            /* 百叶窗已完全翻上去、白天粒子已浮现（+730 起 700ms 渐显）：
             * 端坐剪影此刻才恢复可按（2026-11-12 用户定稿） */
            document.body.classList.remove("figure-lock");
          }, 1540);
        }));
      }, 700);
    }
  }
  pullBtn.addEventListener("click", toggleBlind);
  /* headless 截图/测试用：直接跳到昼夜终态（类名与 toggleBlind 终态一致，不播动画） */
  window.__forceNight = (on) => {
    mode = on ? "night" : "day";
    blind.classList.toggle("lowered", on);
    blind.classList.toggle("circling", false);
    blind.classList.toggle("circling-rev", false);
    blind.classList.toggle("night-color", on);
    blind.classList.toggle("expanded", on);
    blind.classList.toggle("dark", on);
    blind.classList.toggle("slats-off", on);
    nightCanvas.style.opacity = on ? "1" : "0";
    canvas.style.opacity = on ? "0" : "1";
    figNight.style.opacity = on ? "1" : "0";
    figZzz.style.opacity = on ? "1" : "0";
    figDay.style.opacity = on ? "0" : "1";
    document.body.classList.toggle("night", on);
  };
  /* 测试/验证用：读内容粒子锚点（item id + 原位坐标）。昼夜共用同一数组，
   * 白天两次读取、昼夜各读一次结果都必须完全一致——位置对应的结构保证。
   * 窄屏分页：只返回当前页（探针/测试看到的可交互集合与真实一致） */
  window.__anchors = () => contentParts.filter(onCurPage).map((p) => ({
    id: p.item.id, x: Math.round(p.hx), y: Math.round(p.hy)
  }));
  /* 测试/验证用：只读贴图表（key → Image/canvas），验证贴图加载与像素颜色 */
  window.__sprites = () => sprites;

  /* ---------- 交互（两个画布共用同一套 handler，位置完全重合） ---------- */
  /* 悬停态清空：指针离开画布或换幕开始时调用——锚点、标题浮层一并撤掉 */
  function clearPointer() {
    mouse.active = false;
    mouse.x = -9999; mouse.y = -9999;
    pinned = null;
    touchOpenPending = null;
    if (anchor) { anchor.selTarget = 0; anchor = null; }
    tf.classList.remove("show");
  }
  /* 最近粒子命中（触摸 pointerdown 用）：与鼠标粘滞捕获不同阈值——
   * 与原鼠标点击判定一致：距锚 < max(52, r*3) 视为按到了那颗 */
  function nearestPart(x, y) {
    let best = null, bestD = Infinity;
    for (const p of contentParts) {
      if (!onCurPage(p)) continue; /* 窄屏分页：其他页的粒子不可命中 */
      const d = Math.hypot(p.hx - x, p.hy - y);
      if (d < Math.max(52, p.r * 3) && d < bestD) { bestD = d; best = p; }
    }
    return best;
  }
  function bindPointer(c) {
    c.addEventListener("pointermove", (e) => {
      const r = canvasRect || canvas.getBoundingClientRect();
      mouse.x = e.clientX - r.left;
      mouse.y = e.clientY - r.top;
      mouse.active = true;
      /* 触摸锁定态下手指再按住滑动 = 回到「浏览」跟随模式：解除锁定，
       * 标题恢复实时跟随手指命中的粒子（滑过空白自然消失） */
      if (TOUCH && pinned && e.pointerType === "touch") {
        pinned = null;
        if (anchor) { anchor.selTarget = 0; anchor = null; }
      }
    });
    /* 触摸松手后浏览器隐式释放指针必发 pointerleave——不能当「手指离开」清场，
     * 否则刚锁定的标题立刻被抹掉（实测：pointerup 锁定后 leave 紧随其后）。
     * 触摸下的清场路径：按空白处（pointerdown 分支）、打开弹窗、换幕 clearPointer */
    c.addEventListener("pointerleave", (e) => {
      if (TOUCH && e.pointerType === "touch" && pinned) return;
      clearPointer();
    });
    c.addEventListener("pointerdown", (e) => {
      if (blindBusy) return; /* 换幕期间粒子不可见：点击一律无效，防止看不见的故事被误弹 */
      touchOpenPending = null; /* 每次按下重新决策：滑动/取消都会自然失效旧待办 */
      const r = canvasRect || canvas.getBoundingClientRect();
      mouse.x = e.clientX - r.left;
      mouse.y = e.clientY - r.top;
      mouse.active = true;
      if (TOUCH && e.pointerType === "touch") {
        /* 触摸按下：①有锁定标题且按的是同一粒子 → 打开弹窗；
         * ②按其他地方 → 取消锁定（若按到新粒子，松手时锁定它）；
         * ③无锁定 → 只显示标题（跟随），松手时锁定。触摸模式
         * pointerdown 一律不直接 openStory——「再按一下才打开」 */
        console.log("[touch] down @", Math.round(mouse.x), Math.round(mouse.y),
          "pinned=", pinned ? pinned.item.id : null,
          "dPinned=", pinned ? Math.round(Math.hypot(pinned.hx - mouse.x, pinned.hy - mouse.y)) : -1);
        if (pinned) {
          /* 锁定态「再按打开」判定放宽到捕获半径（105）：标题正显示在这颗上，
           * 用户按的就是它——紧判定会因手指精度误判成「按空白取消」（实测 flaky）。
           * hx/hy 是固定原位，坐标稳定。
           * 这里只记录待办不真开（见 touchOpenPending 注释）：打开动作在
           * tap 合成的 click 事件里执行 */
          const dPinned = Math.hypot(pinned.hx - mouse.x, pinned.hy - mouse.y);
          if (dPinned < ANCHOR_CAPTURE) {
            touchOpenPending = pinned;
            return;
          }
          const hit = nearestPart(mouse.x, mouse.y);
          pinned = null;
          if (anchor) { anchor.selTarget = 0; anchor = null; }
          if (!hit) {
            /* 按在空白处（点按判定半径内无粒子）：彻底取消——mouse 移出画布，
             * 主循环不再捕获任何粒子，标题随之消失。捕获半径(105)在手机上
             * 覆盖大半屏幕，不用紧判定的话「按空白取消」几乎不可达成 */
            mouse.active = false;
            mouse.x = -9999; mouse.y = -9999;
            return;
          }
          /* 按到另一颗粒子：解除旧锁定，标题切到它（松手时锁定新粒子） */
          return;
        }
        return;
      }
      /* 鼠标：粒子命中即打开弹窗（原逻辑） */
      if (anchor && Math.hypot(anchor.hx - mouse.x, anchor.hy - mouse.y) < Math.max(52, anchor.r * 3)) {
        openStory(anchor.item, {
          x: r.left + anchor.x,
          y: r.top + anchor.y - anchor.r - 34
        });
      }
    });
    /* 触摸松手：手指位置现场命中锁定（不依赖主循环 anchor——粒子漂移/粘滞
     * 清除都可能让它恰好为空），锁定后标题持续存在；空白处松手则不锁定 */
    c.addEventListener("pointerup", (e) => {
      if (!TOUCH || e.pointerType !== "touch" || blindBusy || modalOpen || whisperOpen) return;
      const r = canvasRect || canvas.getBoundingClientRect();
      mouse.x = e.clientX - r.left;
      mouse.y = e.clientY - r.top;
      mouse.active = true;
      const hit = nearestPart(mouse.x, mouse.y);
      pinned = hit || anchor || null;
      if (pinned && !anchor) { anchor = pinned; anchor.selTarget = 1; }
    });
    /* pointercancel：与 leave 同理——touchEnd 后浏览器隐式释放会补发 cancel
     * （实测迟发且无条件清场会毁掉刚锁定的标题），锁定态保留 */
    c.addEventListener("pointercancel", (e) => {
      if (TOUCH && e.pointerType === "touch" && pinned) return;
      clearPointer();
    });
    /* 触摸 tap 的合成 click：真正打开弹窗的位置（2026-11-13 修「弹窗闪开即关」）。
     * tap 全程弹窗未开 → click 的 hit test 稳定命中画布（打不到 modal-mask）；
     * click 里 openStory 之后不再有任何后续手势事件，弹窗稳定保持打开。
     * 鼠标不受影响：pending 只在触摸锁定态按下时设置 */
    c.addEventListener("click", (e) => {
      if (!TOUCH || !touchOpenPending || modalOpen || whisperOpen || blindBusy) return;
      const p = touchOpenPending;
      touchOpenPending = null;
      const r = canvasRect || canvas.getBoundingClientRect();
      openStory(p.item, {
        x: r.left + p.x,
        y: r.top + p.y - p.r - 34
      });
    });
  }
  bindPointer(canvas);
  bindPointer(nightCanvas);

  function updateAnchor() {
    /* blindBusy：换幕期间粒子/星星不可见——不捕获锚点（悬停标题与点击弹故事随之失效） */
    if (!mouse.active || modalOpen || whisperOpen || blindBusy) {
      if (anchor) anchor.selTarget = 0;
      anchor = null;
      return;
    }
    /* 触摸锁定态：标题钉在这颗粒子上持续存在，不随主循环重算
     * （modal/whisper/blindBusy 打开时上方已统一清掉） */
    if (TOUCH && pinned) { anchor = pinned; return; }
    if (anchor && anchor.selTarget === 1) {
      const dCur = Math.hypot(anchor.hx - mouse.x, anchor.hy - mouse.y);
      if (dCur < ANCHOR_HOLD) {
        /* 粘滞区内：另一颗明显更近（近 28% 以上）就切换 */
        let best = null, bestD = dCur;
        for (const p of contentParts) {
          if (!onCurPage(p)) continue; /* 窄屏分页：其他页不参与捕获 */
          const d = Math.hypot(p.hx - mouse.x, p.hy - mouse.y);
          if (d < bestD * 0.72) { bestD = d; best = p; }
        }
        if (best) {
          anchor.selTarget = 0;
          anchor = best;
          anchor.selTarget = 1;
        }
        return;
      }
      anchor.selTarget = 0;
      anchor = null;
    }
    let best = null, bestD = ANCHOR_CAPTURE;
    for (const p of contentParts) {
      if (!onCurPage(p)) continue; /* 窄屏分页：其他页不参与捕获 */
      const d = Math.hypot(p.hx - mouse.x, p.hy - mouse.y);
      if (d < bestD) { bestD = d; best = p; }
    }
    if (best && best !== anchor) {
      if (anchor) anchor.selTarget = 0;
      anchor = best;
      anchor.selTarget = 1;
    }
  }

  function updateTitleFloat() {
    if (anchor && !modalOpen && !whisperOpen) {
      const it = anchor.item;
      const dayMode = mode === "day" && !!it.day;
      tfTitle.textContent = dayMode ? it.day.title : it.title;
      /* 落款：白天一律没有；黑夜只有挂了 person 的完整故事才有。
       * 无落款时整行隐藏（2026-11-12 用户定稿：小纸条/小树叶标识全站移除） */
      const sub = dayMode ? "" : (it.person || it.sub || "");
      tfSub.textContent = sub;
      tfSub.hidden = !sub;
      const r = canvasRect || canvas.getBoundingClientRect();
      const gap = 12;
      /* 触摸模式：手指按在锚点上会盖住上方 ~44px 区域，标题整体抬高避开手指 */
      const lift = TOUCH ? 44 : 0;
      const h = tf.offsetHeight || 58;
      const half = tf.offsetWidth / 2 || 120;
      const tipX = r.left + anchor.x;
      const tipY = r.top + anchor.y - anchor.r * 1.25 - lift;
      let top = tipY - gap - h;
      if (top < 8) {
        top = r.top + anchor.y + anchor.r * 1.25 + lift + gap;
        tf.classList.add("below");
      } else {
        tf.classList.remove("below");
      }
      /* 定位一律取整 px（2026-11-11 用户反馈「行间距颤抖」）：浮层随粒子逐帧
       * 移动时，半像素偏移会让文字每帧亚像素渲染都不一样=行间距看着在抖；
       * 整数定位让每一帧的文字都清晰稳定。水平居中由 JS 直接算出左上角
       * （CSS 不再用 translate(-50%)，那正是负半像素位移的来源） */
      tf.style.left = Math.round(Math.min(Math.max(tipX, half + 8), window.innerWidth - half - 8) - half) + "px";
      tf.style.top = Math.round(top) + "px";
      tf.classList.add("show");
      return;
    }
    tf.classList.remove("show");
  }

  /* ---------- 主循环 ---------- */
  let last = 0;
  function frame(t) {
    const dt = Math.min((t - last) / 1000 || 0.016, 0.033);
    last = t;
    updateAnchor();

    /* 换幕动画期间两块画布都不可见/近乎透明——跳过清屏和绘制，
     * 把主线程整个让给 CSS 3D 翻转；逐帧粒子绘制抢帧会让翻转一卡一卡 */
    const dayVis = parseFloat(getComputedStyle(canvas).opacity) > 0.02;
    const nightVis = parseFloat(getComputedStyle(nightCanvas).opacity) > 0.02;
    if (dayVis) ctx.clearRect(0, 0, W, H);
    if (nightVis) ctxN.clearRect(0, 0, W, H);

    /* 物理更新（两个模式共用一套粒子状态） */
    for (const p of particles) {
      const st = p.selTarget || 0;
      p.selT += (st - p.selT) * Math.min(1, dt * SEL_EASE);
      if (p.selT < 0.001) p.selT = 0;

      const fx = AMP ? Math.sin(t * 0.00045 + p.phase) * AMP : 0;
      const fy = AMP ? Math.cos(t * 0.00038 + p.phase * 1.3) * AMP : 0;
      const dampF = Math.exp(-DAMP * dt);

      if (p.selTarget === 1 && p.selT > 0.02) {
        const tx = p.hx + fx * 1.6, ty = p.hy + fy * 1.6;
        p.vx = (p.vx + (tx - p.x) * SPRING * 1.7 * dt) * dampF;
        p.vy = (p.vy + (ty - p.y) * SPRING * 1.7 * dt) * dampF;
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.fx = fx * 1.6; p.fy = fy * 1.6;
      } else {
        let ax = (p.hx - p.x) * SPRING;
        let ay = (p.hy - p.y) * SPRING;
        const dxh = p.x - p.hx, dyh = p.y - p.hy;
        const dh = Math.hypot(dxh, dyh);
        const maxD = p.deco ? MAX_DISPLACE_DECO : MAX_DISPLACE_STORY;
        if (dh > maxD) {
          const over = (dh - maxD) / maxD;
          ax -= (dxh / dh) * over * over * 2600;
          ay -= (dyh / dh) * over * over * 2600;
        }
        if (mouse.active && !modalOpen) {
          const dx = p.x - mouse.x, dy = p.y - mouse.y;
          const d = Math.hypot(dx, dy);
          if (d < REPEL_R && d > 0.001) {
            const f = Math.pow(1 - d / REPEL_R, 2) * REPEL_F;
            ax += (dx / d) * f; ay += (dy / d) * f;
          }
        }
        p.vx = (p.vx + ax * dt) * dampF;
        p.vy = (p.vy + ay * dt) * dampF;
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.fx = fx; p.fy = fy;
      }
    }

    /* 绘制：当前模式的画布只在该画布实际可见时才画（换幕期间自动让路） */
    const g = mode === "day" ? ctx : ctxN;
    const gVis = mode === "day" ? dayVis : nightVis;
    if (gVis) {
      for (const p of particles) {
        if (!onCurPage(p)) continue; /* 窄屏分页：非当前页内容粒子不绘制 */
        drawParticle(g, p, t);
      }
      if (anchor && anchor.selT > 0.02) drawParticle(g, anchor, t);
    }

    ropeSync(); /* 梯绳跟随：翻转期间绳末端实时连着穿孔圆点 */
    updateTitleFloat();
    requestAnimationFrame(frame);
  }

  function drawParticle(c, p, t) {
    /* 选中放大收敛到约 1.22 倍 + 轻微呼吸（之前 2.3 倍膨胀会显得恶心） */
    const breathe = p.selT > 0 ? Math.sin(t * 0.003 + p.phase) * 0.02 : 0;
    const scale = 1 + p.selT * (0.22 + breathe);
    const x = p.x + (p.fx || 0), y = p.y + (p.fy || 0);

    if (mode === "day") {
      /* 白天：圆形贴图（大小随机，无旋转） */
      const r = p.dayR * scale;
      const spr = sprites[p.dayColor];
      if (spr) {
        if (p.deco) c.globalAlpha = 0.88;
        else c.globalAlpha = 0.8 + 0.2 * Math.min(1, p.selT + 0.2);
        c.drawImage(spr, x - r, y - r, r * 2, r * 2);
        c.globalAlpha = 1;
      } else {
        c.fillStyle = p.dayColor === "bubble" ? "#E41E71" : "#F15961";
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      }
    } else if (p.deco) {
      /* 黑夜微尘：小圆点贴图（png 圆直径=边长 0.72） */
      const spr = sprites[p.nightColor];
      const r = p.nightR * scale;
      if (spr) {
        c.globalAlpha = 0.8;
        const half = r * 1.39;
        c.drawImage(spr, x - half, y - half, half * 2, half * 2);
        c.globalAlpha = 1;
      }
    } else {
      /* 黑夜：五角星贴图（独立 png，星直径=边长一半，固定随机旋转） */
      const spr = sprites["star-" + p.nightColor];
      const r = p.nightR * scale;
      if (spr) {
        c.globalAlpha = 0.92 + 0.08 * Math.min(1, p.selT + 0.2);
        c.save();
        c.translate(x, y);
        c.rotate(p.rot);
        const half = r * 2;
        c.drawImage(spr, -half, -half, half * 2, half * 2);
        c.restore();
        c.globalAlpha = 1;
      } else {
        c.fillStyle = "#F7F3E3";
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      }
    }
  }

  /* ---------- 启动 ---------- */
  /* 窄屏切页（2026-12-07 立稿；2026-12-11 用户修订「流畅切换」）：
   * ① 点击瞬间切 curPage 并更新页码高亮——选中效果零延迟；
   * ② 交叉渐变：原画布保持可见，下一帧渲染循环即按新集合重画（rAF 循环
   *    按 onCurPage 过滤），同时把旧页像素快照到临时 canvas 盖在上方渐隐
   *    ——新页浮现与旧页消失同时发生，无「先隐完再显」的空窗 */
  function switchPage() {
    if (!NARROW_MQ.matches || pageBusy || blindBusy || modalOpen || whisperOpen) return;
    pageBusy = true;
    clearPointer(); /* 旧页粒子即将消失：锁定/悬停标题一并撤掉 */
    curPage = 1 - curPage;
    updatePagePips(); /* 选中效果立刻实现（用户修订①） */
    const el = mode === "day" ? canvas : nightCanvas;
    const snap = document.createElement("canvas");
    snap.width = el.width;
    snap.height = el.height;
    snap.getContext("2d").drawImage(el, 0, 0); /* 旧页像素快照 */
    const cs = getComputedStyle(el);
    const sp = snap.style;
    sp.position = cs.position;
    sp.left = cs.left;
    sp.top = cs.top;
    sp.width = cs.width;
    sp.height = cs.height;
    sp.zIndex = String(parseInt(cs.zIndex, 10) + 1);
    sp.pointerEvents = "none";
    sp.opacity = "1";
    sp.transition = "opacity 440ms var(--ease)";
    el.parentNode.insertBefore(snap, el.nextSibling);
    /* 原画布 opacity 恒 1：下一帧即重画新页；旧页靠快照层渐隐露出（用户修订②） */
    if (el.style.opacity !== "1") el.style.opacity = "1";
    requestAnimationFrame(() => requestAnimationFrame(() => {
      sp.opacity = "0"; /* 双 rAF 确保初始态提交后再触发过渡（同换幕撤 expanded 铁律） */
    }));
    setTimeout(() => {
      snap.remove();
      pageBusy = false;
    }, 520); /* 快照渐隐 440ms（双 rAF 后起播）+ 余量 */
  }
  function updatePagePips() {
    const box = document.getElementById("page-pips");
    if (!box) return;
    box.querySelectorAll(".pip").forEach((el) => {
      el.classList.toggle("on", Number(el.dataset.p) === curPage);
    });
  }
  const pips = document.getElementById("page-pips");
  if (pips) pips.addEventListener("click", switchPage);
  applyNarrow(); /* 首次应用窄屏判定（加 body.narrow / 刷新页码高亮） */

  let resizeTimer = null;
  /* 拖动窗口过程中弹窗实时跟随（2026-12-11 用户：自适应要实时变动）：
   * 直通监听不走 debounce，placeWhisper 是轻操作（读 rect+写样式） */
  window.addEventListener("resize", () => {
    if (whisperOpen) placeWhisper();
  });
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      applyFootH();      /* 折行状态随宽度变：先定底缝高，百叶窗/粒子区随之 */
      buildBlind();      /* 叶片数量随视口重排 */
      buildParticles();  /* 全屏分布按新视口重撒 */
      if (whisperOpen) placeWhisper(); /* 人物位置随 foot 抬高变过：按新几何校正 */
    }, 180);
  });
  /* 字体就绪后文字实际高度才准：重测底缝并按新几何重建（启动阶段无用户状态，重撒无害） */
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      applyFootH();
      buildBlind();
      buildParticles();
    });
  }

  loadSprites(() => {
    buildParticles();
    requestAnimationFrame(frame);
  });
})();

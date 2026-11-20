// 浏览器版引擎加载器 — fetch 成分字典后注入同构引擎工厂（engine.js 需先通过 <script src="../engine.js"> 引入）
// 不再使用 eval 远程执行 Node 代码，消除安全风险与路径强耦合。
// 加载完成后派发 'petfood-ready' 事件，失败派发 'petfood-error'。
window.PetFoodAnalyzer = null;

(async function init() {
  try {
    if (typeof window.PetFoodEngineFactory !== 'function') {
      throw new Error('引擎未加载，请确认 ../engine.js 可访问');
    }
    // 多路径回退：兼容 /demo/、/demo/index.html、以及被部署到子路径的情况
    const candidates = [
      '../data/ingredient_dict.json',
      './data/ingredient_dict.json',
      '/data/ingredient_dict.json',
      'data/ingredient_dict.json'
    ];
    let dict = null;
    let lastErr = null;
    for (const url of candidates) {
      try {
        const res = await fetch(url);
        if (!res.ok) { lastErr = new Error(url + ' → HTTP ' + res.status); continue; }
        dict = await res.json();
        break;
      } catch (e) { lastErr = e; }
    }
    if (!dict) throw new Error('加载成分字典失败' + (lastErr ? '（' + lastErr.message + '）' : ''));
    window.PetFoodAnalyzer = window.PetFoodEngineFactory(dict);
    document.dispatchEvent(new Event('petfood-ready'));
  } catch (e) {
    console.error('引擎初始化失败:', e);
    document.dispatchEvent(new CustomEvent('petfood-error', { detail: e.message }));
  }
})();

(function(){
  "use strict";
  var DATA_URL = './data/foodmap.json?v=f350685287';
  var CLUSTER_ZOOM = 7;
  var CHUNK = 30;
  var reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  /* 터치 기기: 한 손가락 드래그는 페이지 스크롤(지도는 [지도 이동] 토글·전체모드에서만 드래그) */
  var TOUCH = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || (('ontouchstart' in window) && (navigator.maxTouchPoints || 0) > 0);
  var dragOn = false;
  /* 휴대폰 설정(prefers-color-scheme)에 따라 지도 기본맵 자동 전환 — 라이트: OSM 기본맵 / 다크: Esri Dark Gray(무채색, 골드 틴트 없음) */
  var THEME_MQ = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var themeDark = !!(THEME_MQ && THEME_MQ.matches);
  function syncThemeClass(){
    var root = document.documentElement; if (!root) return;
    root.classList.toggle('map-dark', themeDark);
    root.classList.toggle('map-light', !themeDark);
  }
  syncThemeClass();
  var DATA = null, ITEM_BY = {}, CAT_BY = {}, REG_BY = {};
  var map = null, mapReady = false, layers = {}, tileLayers = {};
  var state = { region: 'all', cat: 'all', q: '', sel: null, heritage: true, lx: true, cafe: true };
  var chunkLimit = CHUNK;
  var fsOn = false, scrollY0 = 0;
  var LODGING = {
    gangwon: { label: '아고다 강릉 숙소 검색', url: 'https://app.ac/r3CG7tJ83', aff: true },
    jeju: { label: '아고다 제주 숙소 검색', url: 'https://app.ac/vtnuHwM73', aff: true },
    gyeongsang: { label: '아고다 경주 숙소 검색', url: 'https://app.ac/pjpnYqa63', aff: true },
    jeolla: { label: '여행비교에서 숙소·교통 비교', url: './travel.html#cities', aff: false }
  };

  /* 창모드(~400px) 핏(zoom 6)에서 8권역 클러스터·라벨이 겹치지 않도록 클러스터 표시 좌표를 아주 조금 보정(lat, lng) */
  var CLU_NUDGE = { seoul: [0.20, 0.13], gyeonggi: [-0.13, -0.15], gangwon: [0, 0.62], chungcheong: [-0.40, 0] };
  function cluLatLng(r){
    var c = r.cluster || [r.lat, r.lng];
    var o = CLU_NUDGE[r.id];
    return o ? [c[0] + o[0], c[1] + o[1]] : c;
  }
  function byId(id){ return document.getElementById(id); }
  function qsa(sel, root){ return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s){ return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function catObj(id){ return CAT_BY[id] || { name: id, glyph: '' }; }
  function catName(id){ return catObj(id).name; }
  function regName(id){ return (REG_BY[id] || {}).name || id; }
  function catGlyphSvg(id, cls){
    return '<svg' + (cls ? ' class="' + cls + '"' : '') + ' viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + (catObj(id).glyph || '') + '</svg>';
  }
  function pinGlyphG(id){
    return '<g class="pin-glyph" transform="translate(9,8) scale(.75)">' + (catObj(id).glyph || '') + '</g>';
  }

  var els = {};
  function cacheEls(){
    ['mapWrap','foodMap','mapFallback','mapFs','mapDrag','foodBarN','foodSearch','foodSearchClear','emptyMsg','foodSheet','fsEmoji','fsTitle','fsSub','fsBadges','fsBody','fsClose','foodList','foodListIdx','topBar','regionPick','regionBtn','regionBtnT','regionBtnN','regionMenu','kindPick','kindBtn','kindBtnT','kindBtnN','kindMenu','kindAll','kindAllN','catPick','catBtn','catBtnT','catMenu','ktgHeritageN','ktgLxN','ktgCafeN','lodgingLine','lodgingLink','lodgingNote','sheetDim','listBody','moreWrap','moreN','chkHeritage','chkLx','chkCafe','ktogHeritage','ktogLx','ktogCafe','emptyText','emptyReset'].forEach(function(id){ els[id] = byId(id); });
    els.rchips = qsa('.rchip[data-region]');
    els.mchips = qsa('.mchip[data-cat]');
  }

  /* ── 필터: 지도 위 다크 바의 지역·구분·메뉴 3개 드롭다운(현지인·노포 라임 · LX추천 스카이 민트 · 카페·빵집 웜 앰버) + 검색 ── */
  function isLX(it){ return String(it.basis || '').indexOf('LX 한국국토정보공사') > -1; }
  function isTG(it){ return String(it.basis || '').indexOf('전국팔도 현지인·직장인 검증') > -1; }
  function itemSrc(it){ return it.category === 'bakery' ? 'cafe' : (isLX(it) ? 'lx' : 'heritage'); }
  function typeOk(it){
    var s = itemSrc(it);
    return s === 'cafe' ? state.cafe : (s === 'lx' ? state.lx : state.heritage);
  }
  function allTypes(){ return state.heritage && state.lx && state.cafe; }
  function hay(it){
    return (it.name + ' ' + it.area + ' ' + it.address + ' ' + it.menus.map(function(m){ return m.name; }).join(' ') + ' ' + catName(it.category) + ' ' + regName(it.region)).toLowerCase();
  }
  function qOk(it){
    if (!state.q) return true;
    var h = hay(it);
    return state.q.toLowerCase().split(/\s+/).filter(Boolean).every(function(t){ return h.indexOf(t) > -1; });
  }
  function matches(it){
    if (!typeOk(it)) return false;
    if (state.region !== 'all' && it.region !== state.region) return false;
    if (state.cat !== 'all' && it.category !== state.cat) return false;
    return qOk(it);
  }
  function visibleItems(){ return DATA.items.filter(matches); }
  function noType(){ return !state.heritage && !state.lx && !state.cafe; }

  function scrollBehavior(){ return reduceMotion ? 'auto' : 'smooth'; }
  function scrollToMap(){
    var el = els.mapWrap; if (!el || fsOn) return;
    var top = (window.pageYOffset || document.documentElement.scrollTop || 0) + el.getBoundingClientRect().top - 6;
    window.scrollTo({ top: Math.max(0, top), behavior: scrollBehavior() });
  }

  function regionMenuOpen(){ return !!(els.regionMenu && !els.regionMenu.hidden); }
  function kindMenuOpen(){ return !!(els.kindMenu && !els.kindMenu.hidden); }
  function catMenuOpen(){ return !!(els.catMenu && !els.catMenu.hidden); }
  function revealMenu(el){
    if (!el) return;
    requestAnimationFrame(function(){
      var r = el.getBoundingClientRect();
      var vh = window.innerHeight || document.documentElement.clientHeight || 0;
      if (!vh) return;
      var gap = 10;
      if (r.bottom > vh - gap){
        var dy = Math.min(r.bottom - vh + gap, Math.max(0, r.top - 12));
        if (dy > 0) window.scrollBy({ top: dy, behavior: scrollBehavior() });
      }
    });
  }
  function setMenu(which, open){
    var panes = [['region', els.regionMenu, els.regionBtn], ['kind', els.kindMenu, els.kindBtn], ['cat', els.catMenu, els.catBtn]];
    panes.forEach(function(p){
      var m = p[1], b = p[2]; if (!m || !b) return;
      if (p[0] === which){
        m.hidden = !open;
        b.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (open) revealMenu(m);
      } else if (open){
        m.hidden = true;
        b.setAttribute('aria-expanded', 'false');
      }
    });
  }
  function setRegionMenu(open){ setMenu('region', open); }
  function setKindMenu(open){ setMenu('kind', open); }
  function setCatMenu(open){ setMenu('cat', open); }
  function closeMenus(){
    if (regionMenuOpen()) setRegionMenu(false);
    if (kindMenuOpen()) setKindMenu(false);
    if (catMenuOpen()) setCatMenu(false);
  }
  /* ── 터치·클릭 공용 탭 핸들러: iOS 인앱브라우저에서 버튼 안 SVG 자식 탭이 click으로 안 올 때를 대비해 touchend 폴백 ── */
  function bindTap(el, sel, cb){
    if (!el) return;
    var tid = null, sx = 0, sy = 0, st = 0, moved = false, lastTouch = 0;
    el.addEventListener('touchstart', function(ev){
      var t = ev.target && ev.target.closest ? ev.target.closest(sel) : null;
      if (!t || !el.contains(t) || ev.touches.length !== 1){ tid = null; return; }
      tid = t; sx = ev.touches[0].clientX; sy = ev.touches[0].clientY; st = Date.now(); moved = false;
    }, { passive: true });
    el.addEventListener('touchmove', function(ev){
      if (!tid) return;
      var p = ev.touches[0];
      if (Math.abs(p.clientX - sx) > 10 || Math.abs(p.clientY - sy) > 10) moved = true;
    }, { passive: true });
    el.addEventListener('touchend', function(ev){
      var t = tid; tid = null;
      if (!t || moved || Date.now() - st > 700) return;
      lastTouch = Date.now();
      if (ev.cancelable) ev.preventDefault();
      cb(t);
    }, { passive: false });
    el.addEventListener('touchcancel', function(){ tid = null; }, { passive: true });
    el.addEventListener('click', function(ev){
      var t = ev.target && ev.target.closest ? ev.target.closest(sel) : null;
      if (!t || !el.contains(t)) return;
      if (Date.now() - lastTouch < 800) return; /* touchend가 이미 처리한 탭의 합성 click 무시 */
      cb(t);
    });
  }
  function syncChips(){
    els.rchips.forEach(function(b){ b.setAttribute('aria-pressed', b.getAttribute('data-region') === state.region ? 'true' : 'false'); });
    els.mchips.forEach(function(b){ b.setAttribute('aria-pressed', b.getAttribute('data-cat') === state.cat ? 'true' : 'false'); });
    if (els.regionBtn && els.regionBtnT){
      var rr = REG_BY[state.region] || {};
      els.regionBtnT.textContent = state.region === 'all' ? '전체' : (rr.short || rr.name || state.region);
      els.regionBtn.classList.toggle('on', state.region !== 'all');
    }
    if (els.catBtn && els.catBtnT){
      var cl = state.cat === 'all' ? '전체' : catName(state.cat);
      els.catBtnT.textContent = cl;
      els.catBtn.classList.toggle('on', state.cat !== 'all');
      els.catBtn.setAttribute('aria-label', '메뉴 선택 — ' + cl);
    }
  }
  function syncToggles(){
    if (!els.chkHeritage || !els.chkLx || !els.chkCafe) return;
    els.chkHeritage.checked = state.heritage;
    els.chkLx.checked = state.lx;
    els.chkCafe.checked = state.cafe;
    els.ktogHeritage.classList.toggle('on', state.heritage);
    els.ktogLx.classList.toggle('on', state.lx);
    els.ktogCafe.classList.toggle('on', state.cafe);
    var names = [];
    if (state.heritage) names.push('노포');
    if (state.lx) names.push('LX추천');
    if (state.cafe) names.push('카페');
    var all = allTypes();
    var label = all ? '전체' : (names.length ? names.join('·') : '선택 없음');
    if (els.kindBtnT) els.kindBtnT.textContent = label;
    if (els.kindBtnN) els.kindBtnN.textContent = String(names.length);
    if (els.kindBtn){
      els.kindBtn.classList.toggle('on', !all);
      els.kindBtn.setAttribute('aria-label', '구분 선택 — ' + label + ' ' + names.length + '종');
    }
    if (els.kindAll) els.kindAll.classList.toggle('all-on', all);
    if (els.kindAllN) els.kindAllN.textContent = all ? '3종 모두' : '모두 켜기';
  }
  function updateChipCounts(){
    var base = DATA.items.filter(function(it){ return typeOk(it) && (state.cat === 'all' || it.category === state.cat) && qOk(it); });
    els.rchips.forEach(function(b){
      var r = b.getAttribute('data-region');
      var n = r === 'all' ? base.length : base.filter(function(it){ return it.region === r; }).length;
      var s = b.querySelector('.n'); if (s) s.textContent = String(n);
    });
    if (els.regionBtnN){
      var cur = state.region === 'all' ? base.length : base.filter(function(it){ return it.region === state.region; }).length;
      els.regionBtnN.textContent = String(cur);
      var rr = REG_BY[state.region] || {};
      if (els.regionBtn) els.regionBtn.setAttribute('aria-label', '지역 선택 — ' + (state.region === 'all' ? '전체' : (rr.name || state.region)) + ' ' + cur + '곳');
    }
    /* 메뉴 드롭다운 각 항목 수 — 현재 지역·구분·검색 기준 */
    var mbase = DATA.items.filter(function(it){ return typeOk(it) && (state.region === 'all' || it.region === state.region) && qOk(it); });
    els.mchips.forEach(function(b){
      var c = b.getAttribute('data-cat');
      var n = c === 'all' ? mbase.length : mbase.filter(function(it){ return it.category === c; }).length;
      var s = b.querySelector('.mn'); if (s) s.textContent = String(n);
    });
    /* 구분 3종 각각 수 — 현재 지역·메뉴·검색 기준(구분 필터 제외) */
    var tbase = DATA.items.filter(function(it){ return (state.region === 'all' || it.region === state.region) && (state.cat === 'all' || it.category === state.cat) && qOk(it); });
    var tn = { heritage: 0, lx: 0, cafe: 0 };
    tbase.forEach(function(it){ tn[itemSrc(it)]++; });
    if (els.ktgHeritageN) els.ktgHeritageN.textContent = String(tn.heritage);
    if (els.ktgLxN) els.ktgLxN.textContent = String(tn.lx);
    if (els.ktgCafeN) els.ktgCafeN.textContent = String(tn.cafe);
  }
  function updateLodging(){
    var line = els.lodgingLine, a = els.lodgingLink, note = els.lodgingNote;
    if (!line || !a) return;
    var L = state.region !== 'all' ? LODGING[state.region] : null;
    if (!L){ line.hidden = true; return; }
    line.hidden = false;
    a.textContent = '이 지역 숙소 보기 → ' + L.label;
    a.setAttribute('href', L.url);
    if (L.aff){
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'nofollow sponsored noopener noreferrer');
      a.setAttribute('data-aff', '1');
      note.textContent = '제휴 링크 포함 · 구매해도 가격은 같습니다 · 링크 확인 2026-12-25';
    } else {
      a.removeAttribute('target');
      a.setAttribute('rel', 'noopener noreferrer');
      a.removeAttribute('data-aff');
      note.textContent = '전라 권역 전용 숙소 제휴 링크는 준비 중 — 여행비교에서 도시별 교통·숙소를 확인하세요';
    }
  }
  function syncHash(){
    if (state.sel) return;
    var h;
    if (state.region === 'all' && state.cat === 'all' && allTypes()) h = '#map';
    else if (state.cat === 'all' && !state.heritage && !state.lx && state.cafe) h = '#' + state.region + '-bakery';
    else if (state.cat === 'all' && state.heritage && state.lx && !state.cafe) h = '#' + state.region + '-food';
    else if (state.cat === 'all' && !state.heritage && state.lx && !state.cafe) h = '#' + state.region + '-lx';
    else if (state.cat === 'all' && state.heritage && !state.lx && !state.cafe) h = '#' + state.region + '-heritage';
    else h = '#' + state.region + '-' + state.cat;
    try{ history.replaceState(null, '', h); }catch(e){}
  }

  /* ── 적용 조건 칩 바 + [↺ 초기화] 1탭 복귀 ── */
  function activeChips(){
    var out = [];
    if (state.region !== 'all'){
      var rr = REG_BY[state.region] || {};
      out.push({ t: rr.short || rr.name || state.region, c: 'r' });
    }
    if (!allTypes()){
      var on = [];
      if (state.heritage) on.push('현지인·노포');
      if (state.lx) on.push('LX추천');
      if (state.cafe) on.push('카페');
      out.push({ t: on.length === 1 ? on[0] : (on.length ? on.join(' + ') : '출처 없음'), c: 's' });
    }
    if (state.cat !== 'all') out.push({ t: catName(state.cat), c: 'm' });
    if (state.q) out.push({ t: '\u201c' + state.q + '\u201d', c: 'q' });
    return out;
  }
  function updateFilterBar(){
    if (!els.filterBar) return;
    var chips = activeChips();
    els.filterBar.hidden = chips.length === 0;
    if (els.filterChips) els.filterChips.innerHTML = chips.map(function(c){ return '<span class="fchip ' + c.c + '">' + esc(c.t) + '</span>'; }).join('');
  }
  function resetFilters(){
    closeMenus();
    if (state.sel) closeItem(true);
    state.region = 'all'; state.cat = 'all'; state.q = '';
    state.heritage = true; state.lx = true; state.cafe = true;
    if (els.foodSearch) els.foodSearch.value = '';
    if (els.foodSearchClear) els.foodSearchClear.classList.remove('on');
    resetChunk();
    syncChips(); syncToggles(); updateLodging();
    updateList(); renderMarkers();
    flyKorea(true);
    syncHash();
  }
  /* ── 목록 지연 렌더링: 초기 30곳 + [더 보기] (권역 선택·검색 시 해당 결과 전체) ── */
  function cardHtml(it){
    var menus = it.menus.map(function(m){ return m.name; }).join(' · ');
    var lxBadge = isLX(it) ? '<span class="fc-lx">LX추천</span>' : '';
    return '<button type="button" class="fcard' + (state.sel === it.id ? ' on' : '') + '" data-id="' + esc(it.id) + '" data-region="' + esc(it.region) + '" data-cat="' + esc(it.category) + '" data-src="' + itemSrc(it) + '" aria-label="' + esc(it.name + ' — ' + it.area + ', ' + menus) + '">' +
      '<span class="fc-top"><span class="fc-cat">' + catGlyphSvg(it.category) + esc(catName(it.category)) + '</span>' + lxBadge + '<span class="fc-area">' + esc(it.area) + '</span></span>' +
      '<span class="fc-name">' + esc(it.name) + '</span>' +
      '<span class="fc-menu">' + esc(menus) + '</span>' +
      '<span class="fc-go">지도에서 보기 →</span></button>';
  }
  function renderList(){
    var vis = visibleItems();
    var lazy = (state.region === 'all' && !state.q);
    var limit = lazy ? Math.min(chunkLimit, vis.length) : vis.length;
    var shown = vis.slice(0, limit);
    var byReg = {}, totalReg = {};
    shown.forEach(function(it){ (byReg[it.region] = byReg[it.region] || []).push(it); });
    vis.forEach(function(it){ totalReg[it.region] = (totalReg[it.region] || 0) + 1; });
    var html = '';
    DATA.regions.forEach(function(r){
      var g = byReg[r.id]; if (!g) return;
      var rn = g.length < totalReg[r.id] ? (g.length + '/' + totalReg[r.id]) : String(totalReg[r.id]);
      html += '<div class="rgroup" data-region="' + r.id + '"><div class="rgroup-h"><h3>' + esc(r.name) + '</h3><span class="rg-n">' + rn + '곳</span><span class="rg-line" aria-hidden="true"></span></div><div class="fgrid">' + g.map(cardHtml).join('') + '</div></div>';
    });
    els.listBody.innerHTML = html;
    var rest = vis.length - shown.length;
    if (els.moreWrap){
      els.moreWrap.hidden = rest <= 0;
      if (rest > 0) els.moreN.textContent = '— 남은 ' + rest + '곳';
    }
    els.foodBarN.textContent = vis.length + '곳';
    els.foodListIdx.textContent = 'PLACES · ' + vis.length;
    els.emptyMsg.hidden = vis.length !== 0;
    var emptyLine = noType() ? '볼 항목을 1개 이상 선택해 주세요 — 지도 위 구분 드롭다운에서 현지인·노포·LX추천·카페를 선택하면 핀이 다시 나타납니다.' : '조건에 맞는 가게가 없어요 — 다른 권역이나 메뉴를 골라 보세요.';
    if (els.emptyText) els.emptyText.textContent = emptyLine; else els.emptyMsg.textContent = emptyLine;
    updateChipCounts();
    updateFilterBar();
  }
  function updateList(){
    var vis = visibleItems();
    if (state.sel && !vis.some(function(it){ return it.id === state.sel; })) closeItem(true);
    renderList();
    updateLodging();
  }

  /* ── 지도 (Leaflet preferCanvas: 실선을 캔버스 1장에) ── */
  function pinIcon(it){
    return L.divIcon({
      className: 'tm-ic',
      html: '<div class="pin" data-id="' + esc(it.id) + '" data-cat="' + esc(it.category) + '" data-src="' + itemSrc(it) + '">' +
        '<span class="pin-pulse" aria-hidden="true"></span>' +
        '<span class="pin-hit" aria-hidden="true"></span>' +
        '<svg class="pin-svg" width="36" height="44" viewBox="0 0 36 44" aria-hidden="true" focusable="false">' +
          '<path class="pin-body" d="M18 1.5C9.7 1.5 3 8.2 3 16.5c0 10.4 12.4 22.8 14.1 24.5.5.5 1.3.5 1.8 0C20.6 39.3 33 26.9 33 16.5 33 8.2 26.3 1.5 18 1.5Z"/>' +
          pinGlyphG(it.category) +
        '</svg>' +
        '<span class="pin-lbl">' + esc(it.name) + '</span></div>',
      iconSize: [0,0], iconAnchor: [0,0]
    });
  }
  function clusterIcon(r){
    return L.divIcon({
      className: 'tm-ic',
      html: '<div class="clu' + (r.id === 'chungcheong' ? ' ll' : '') + '" data-region="' + esc(r.id) + '"><span class="clu-pulse" aria-hidden="true"></span><span class="clu-c"><b class="clu-b">' + r.count + '</b></span><span class="clu-l">' + esc(r.name) + '</span></div>',
      iconSize: [0,0], iconAnchor: [0,0]
    });
  }
  function buildMarkers(){
    DATA.regions.forEach(function(r){
      var cp = cluLatLng(r);
      layers['clu:' + r.id] = L.marker(cp, { icon: clusterIcon(r), zIndexOffset: 400, title: r.name + ' ' + r.count + '곳 모아 보기' })
        .on('click', function(){ selectRegion(r.id); });
    });
    DATA.items.forEach(function(it){
      layers['pin:' + it.id] = L.marker([it.lat, it.lng], { icon: pinIcon(it), zIndexOffset: 300, title: it.name + ' — 가게 요약 보기' })
        .on('click', function(){ openItem(it.id, { popup: true }); });
    });
  }
  /* ── 기본맵 타일: 라이트=OSM 표준 기본맵(한글 라벨) · 다크=Esri Dark Gray Canvas(무채색) ── */
  function showThemeTiles(){
    if (!mapReady || !map) return;
    ['light', 'darkBase', 'darkRef'].forEach(function(k){
      var l = tileLayers[k]; if (l && map.hasLayer(l)) map.removeLayer(l);
    });
    if (themeDark){
      tileLayers.darkBase.addTo(map);
      tileLayers.darkRef.addTo(map);
    } else {
      tileLayers.light.addTo(map);
    }
  }
  function onColorSchemeChange(){
    var dark = !!(THEME_MQ && THEME_MQ.matches);
    if (dark === themeDark) return;
    themeDark = dark;
    syncThemeClass();
    showThemeTiles();
    routeKeys = '';
    syncRoute();
  }
  function initMap(){
    if (typeof L === 'undefined' || !L.map){ var fb = els.mapFallback; if (fb) fb.hidden = false; return; }
    if (TOUCH && els.mapWrap) els.mapWrap.classList.add('touch');
    map = L.map(els.foodMap, {
      preferCanvas: true,
      zoomControl: false,
      dragging: !TOUCH,
      minZoom: 5, maxZoom: 16,
      zoomSnap: 0.25, zoomDelta: 0.5,
      wheelPxPerZoomLevel: 110,
      worldCopyJump: false,
      maxBounds: [[30.4, 119.2], [42.6, 136.8]],
      maxBoundsViscosity: 0.85,
      attributionControl: true
    });
    if (map.attributionControl) map.attributionControl.setPrefix(false);
    var OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
    var ESRI_ATTR = 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors';
    tileLayers.light = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, minZoom: 5, attribution: OSM_ATTR, className: 'tile-base tile-light'
    });
    tileLayers.darkBase = L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 16, minZoom: 5, attribution: ESRI_ATTR, className: 'tile-base tile-dark'
    });
    tileLayers.darkRef = L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 16, minZoom: 5, className: 'tile-ref tile-dark'
    });
    if (THEME_MQ){
      if (THEME_MQ.addEventListener) THEME_MQ.addEventListener('change', onColorSchemeChange);
      else if (THEME_MQ.addListener) THEME_MQ.addListener(onColorSchemeChange);
    }
    L.control.zoom({ position: 'topright' }).addTo(map);
    buildMarkers();
    buildNight();
    map.on('zoomend', function(){
      renderMarkers();
      /* +/- 확대·축소로 열린 팝업이 컨트롤·지도 밖으로 밀리지 않게 다시 맞춘다 */
      if (pinPopup && pinPopup.isOpen && pinPopup.isOpen() && pinPopup._adjustPan) pinPopup._adjustPan();
    });
    map.on('click', function(){ closeMenus(); if (state.sel) closeItem(false); });
    mapReady = true;
    showThemeTiles();
    flyKorea(false);
    renderMarkers();
    syncDrag();
  }

  /* ── 터치 스크롤 우선: [지도 이동] 토글·전체모드에서만 지도 드래그, PC는 항상 드래그 ── */
  function syncDrag(){
    if (!mapReady || !map || !map.dragging) return;
    var on = fsOn ? true : (TOUCH ? dragOn : true);
    if (on) map.dragging.enable(); else map.dragging.disable();
    if (els.mapWrap) els.mapWrap.classList.toggle('drag-on', !!(TOUCH && !fsOn && dragOn));
    if (els.mapDrag) els.mapDrag.setAttribute('aria-pressed', (TOUCH && dragOn) ? 'true' : 'false');
  }
  function setDragMode(on){
    if (fsOn) return;
    dragOn = !!on;
    syncDrag();
  }

  var lastSel = null;
  function renderMarkers(){
    if (!mapReady) return;
    var z = map.getZoom();
    var vis = visibleItems();
    var useClusters = (state.region === 'all' && state.cat === 'all' && state.heritage && !state.q && z < CLUSTER_ZOOM);
    var want = {};
    if (useClusters){
      DATA.regions.forEach(function(r){
        if (vis.some(function(it){ return it.region === r.id; })) want['clu:' + r.id] = true;
      });
    } else {
      vis.forEach(function(it){ want['pin:' + it.id] = true; });
    }
    Object.keys(layers).forEach(function(k){
      var m = layers[k], on = !!want[k], has = map.hasLayer(m);
      if (on && !has) m.addTo(map);
      else if (!on && has) map.removeLayer(m);
    });
    if (useClusters){
      DATA.regions.forEach(function(r){
        var m = layers['clu:' + r.id]; if (!m || !want['clu:' + r.id]) return;
        var el = m.getElement(); if (!el) return;
        var b = el.querySelector('.clu-b');
        var n = vis.filter(function(it){ return it.region === r.id; }).length;
        if (b) b.textContent = String(n);
      });
    }
    els.mapWrap.classList.toggle('lbl', !useClusters && vis.length <= 6 && !state.sel);
    if (lastSel && lastSel !== layers['pin:' + state.sel]){
      lastSel.setZIndexOffset(300);
      var lp = lastSel.getElement(); var lpp = lp ? lp.querySelector('.pin') : null; if (lpp) lpp.classList.remove('on');
    }
    lastSel = null;
    if (state.sel){
      var sm = layers['pin:' + state.sel];
      if (sm){ var sp = sm.getElement(); if (sp){ var pp = sp.querySelector('.pin'); if (pp) pp.classList.add('on'); } sm.setZIndexOffset(650); lastSel = sm; }
    }
    syncRoute();
  }

  function isCompactFit(){ return mapReady && map.getSize().y < 480; }
  function fitPadTop(){ return isCompactFit() ? 26 : 56; }
  function fitPadBottom(){ return isCompactFit() ? 16 : 28; }
  /* 지도 위 필터 오버레이가 없어져 상단 여백을 줄이고, 창모드(~400px)에서는 8권역 클러스터가 잘림 없이
     다 들어오는 zoom 6 핏, 전체화면·PC(높이 ≥480)는 korea_bounds fit(최대 6.5) */
  function flyKorea(animate){
    if (!mapReady) return;
    var bounds = DATA.korea_bounds;
    var o = { paddingTopLeft: [34, 34], paddingBottomRight: [46, 32], maxZoom: 6.5 };
    if (isCompactFit()){
      bounds = L.latLngBounds(DATA.regions.map(function(r){ return cluLatLng(r); }));
      /* 우측 +/−·전체보기 컨트롤과 겹치지 않도록 오른쪽 여백을 넓게(모바일 320px 포함) */
      o = { paddingTopLeft: [24, 36], paddingBottomRight: [60, 30], maxZoom: 6 };
    }
    if (reduceMotion || animate === false){ o.animate = false; map.fitBounds(bounds, o); }
    else { o.duration = 0.9; map.flyToBounds(bounds, o); }
  }
  function flyToItems(items, animate){
    if (!mapReady) return;
    if (!items.length){ flyKorea(animate === false ? false : true); return; }
    var b = L.latLngBounds(items.map(function(it){ return [it.lat, it.lng]; }));
    var o = { paddingTopLeft: [isCompactFit() ? 22 : 28, fitPadTop()], paddingBottomRight: [isCompactFit() ? 22 : 28, fitPadBottom()], maxZoom: 12 };
    if (reduceMotion || animate === false){ o.animate = false; map.fitBounds(b, o); }
    else { o.duration = 0.9; map.flyToBounds(b, o); }
  }
  function refitForSize(){
    if (!mapReady) return;
    if (state.sel){
      var it = ITEM_BY[state.sel];
      if (it){ map.setView(pinTarget(it, 13), 13, { animate: false }); return; }
    }
    if (state.region === 'all' && state.cat === 'all' && !state.q){ flyKorea(false); return; }
    var vis = visibleItems();
    if (!vis.length){ flyKorea(false); return; }
    var b = L.latLngBounds(vis.map(function(it){ return [it.lat, it.lng]; }));
    map.fitBounds(b, { paddingTopLeft: [isCompactFit() ? 22 : 28, fitPadTop()], paddingBottomRight: [isCompactFit() ? 22 : 28, fitPadBottom()], maxZoom: 12, animate: false });
  }
  /* ── 전체화면 토글(⛶): CSS fixed 100vw×100dvh 오버레이 ── */
  function setFullscreen(on){
    on = !!on;
    if (on === fsOn) return;
    closeMenus();
    fsOn = on;
    var root = document.documentElement;
    if (on){
      scrollY0 = window.pageYOffset || document.documentElement.scrollTop || 0;
      els.mapWrap.classList.add('fs');
      root.classList.add('mapfs-lock');
      els.mapFs.setAttribute('aria-pressed', 'true');
      els.mapFs.setAttribute('aria-label', '전체모드 닫기');
      els.mapFs.setAttribute('title', '전체모드 닫기');
    } else {
      els.mapWrap.classList.remove('fs');
      root.classList.remove('mapfs-lock');
      els.mapFs.setAttribute('aria-pressed', 'false');
      els.mapFs.setAttribute('aria-label', '전체모드로 보기 — 지도를 화면 전체로');
      els.mapFs.setAttribute('title', '전체모드');
    }
    if (mapReady) map.invalidateSize({ animate: false });
    syncDrag();
    if (on){
      refitForSize();
    } else {
      try { window.scrollTo(0, scrollY0); }catch(e){}
      if (state.sel) scrollToMap();
      else refitForSize();
    }
    if (state.sel && !els.foodSheet.classList.contains('open')) showPinPopup(ITEM_BY[state.sel]);
  }
  function pinTarget(it, z){
    var ll = L.latLng(it.lat, it.lng);
    var size = map.getSize();
    var topPad = fsOn ? 58 : 30, bottomPad = fsOn ? Math.min(400, Math.round(size.y * 0.48)) : 70;
    var visH = Math.max(70, size.y - topPad - bottomPad);
    var y = topPad + visH / 2;
    var dy = size.y / 2 - y;
    var pt = map.project(ll, z).add(L.point(0, dy));
    return map.unproject(pt, z);
  }

  /* ── 야경 도시 불빛 · 정적 연결 실선 (preferCanvas) ── */
  var routeLayers = [];
  var routeKeys = '';

  function buildNight(){
    DATA.regions.forEach(function(r){
      var cp = cluLatLng(r);
      L.marker(cp, { icon: L.divIcon({ className: 'tm-ic', html: '<div class="cityglow"><i></i></div>', iconSize: [0, 0], iconAnchor: [0, 0] }), interactive: false, keyboard: false, zIndexOffset: -100 }).addTo(map);
    });
  }
  function kmDist(a, b){
    var R = 6371, r = Math.PI / 180;
    var dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function clearRoute(){
    routeLayers.forEach(function(l){ if (map.hasLayer(l)) map.removeLayer(l); });
    routeLayers = [];
  }
  function addLink(pts){
    if (pts.length < 2) return;
    var line = L.polyline(pts, { color: themeDark ? '#C8FF3E' : '#0F1115', weight: 1, opacity: themeDark ? .26 : .2, interactive: false });
    line.addTo(map);
    routeLayers.push(line);
  }
  function nearestPairs(list){
    var seen = {}, out = [];
    list.forEach(function(a){
      var best = null, bd = 1e9;
      list.forEach(function(b){
        if (b === a) return;
        var d = kmDist(a, b);
        if (d < bd){ bd = d; best = b; }
      });
      if (!best) return;
      var k1 = a.id < best.id ? a.id + '|' + best.id : best.id + '|' + a.id;
      if (seen[k1]) return;
      seen[k1] = true;
      out.push([[a.lat, a.lng], [best.lat, best.lng]]);
    });
    return out;
  }
  function syncRoute(){
    if (!mapReady) return;
    var vis = visibleItems();
    var clusterView = (state.region === 'all' && state.cat === 'all' && state.heritage && !state.q && map.getZoom() < CLUSTER_ZOOM);
    var key = (clusterView ? 'c|' : 'p|') + vis.map(function(it){ return it.id; }).join('|');
    if (key === routeKeys) return;
    routeKeys = key;
    clearRoute();
    if (clusterView){
      var has = {};
      vis.forEach(function(it){ has[it.region] = true; });
      var pts = [];
      ['seoul','gyeonggi','chungcheong','jeolla','jeju','busan','gyeongsang','gangwon'].forEach(function(rid){
        var r = REG_BY[rid]; if (!r || !has[rid]) return;
        var cp = cluLatLng(r);
        pts.push([cp[0], cp[1]]);
      });
      if (pts.length >= 2){ pts.push(pts[0]); addLink(pts); }
      return;
    }
    var groups = {};
    vis.forEach(function(it){ (groups[it.region] = groups[it.region] || []).push(it); });
    DATA.regions.forEach(function(r){
      var g = groups[r.id]; if (!g || g.length < 2) return;
      nearestPairs(g).forEach(addLink);
    });
  }

  /* ── 가게 카드 ── */
  function renderSheet(it){
    els.fsEmoji.innerHTML = catGlyphSvg(it.category);
    els.fsTitle.innerHTML = esc(it.name) + ' <span class="area">' + esc(it.area) + '</span>';
    els.fsSub.textContent = it.menus.map(function(m){ return m.name; }).join(' · ');
    var checkSvg = '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M1.8 6.2 4.6 9l5.6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    var badges = (isLX(it) ? '<span class="fsb lx">LX추천</span>' : (isTG(it) ? '' : '<span class="fsb stamp">노포</span>')) +
      '<span class="fsb lime">' + checkSvg + '현지인 검증</span>' +
      '<span class="fsb">' + esc(regName(it.region)) + '</span>' +
      '<span class="fsb' + (it.category === 'bakery' ? ' amber' : '') + '">' + esc(catName(it.category)) + '</span>' +
      (it.since ? '<span class="fsb">' + esc(it.since) + '년</span>' : '');
    els.fsBadges.innerHTML = badges;
    var tel = (it.phone || '').replace(/[^0-9+]/g, '');
    var knownCount = it.menus.filter(function(m){ return m.price && m.price !== '방문 전 확인'; }).length;
    var menuLine = it.menus.map(function(m){ return m.price && m.price !== '방문 전 확인' ? (m.name + ' ' + m.price) : m.name; }).join(' · ');
    if (knownCount === 0) menuLine += (it.priceText && it.priceText !== '방문 확인') ? (' — ' + it.priceText) : ' — 가격 방문 전 확인';
    var parkWait = (it.parking || it.waiting) ? [it.parking, it.waiting].filter(Boolean).join(' · ') : '주차·대기 방문 전 확인';
    var rows = [
      ['주소', esc(it.address)],
      ['메뉴·가격', esc(menuLine)],
      ['영업·휴무', esc(it.hours.text) + ' · ' + esc(parkWait)],
      ['전화', it.phone ? '<a href="tel:' + esc(tel) + '">' + esc(it.phone) + '</a>' : '방문 전 확인']
    ];
    var links = it.links || {};
    var html = '<a class="fs-btn primary" href="' + esc(links.naver) + '" target="_blank" rel="noopener noreferrer">네이버지도에서 보기</a>';
    if (links.kakao) html += '<a class="fs-btn" href="' + esc(links.kakao) + '" target="_blank" rel="noopener noreferrer">카카오맵</a>';
    html += '<a class="fs-btn" href="' + esc(links.google) + '" target="_blank" rel="noopener noreferrer">구글 지도</a>';
    els.fsBody.innerHTML =
      '<p class="fs-desc">' + esc(it.desc) + '</p>' +
      '<dl class="fs-info">' + rows.map(function(r){ return '<div><dt>' + r[0] + '</dt><dd>' + r[1] + '</dd></div>'; }).join('') + '</dl>' +
      '<div class="fs-links">' + html + '</div>' +
      '<p class="fs-verify"><b>선정 근거</b> · ' + esc(it.basis) + ' · 가게명·주소·좌표·영업상태는 ' + esc(it.verifiedAt) + ' 지도(카카오·구글) 기준으로 확인했습니다. 영업 중인 곳만 수록했고, 가격·영업시간·휴무·주차는 바뀔 수 있으니 방문 전 확인하세요.</p>';
  }

  /* ── 핀 위 Leaflet 커스텀 팝업(.pin-pop) · 하단 상세 시트 ── */
  var pinPopup = null;
  function popupHtml(it){
    var m = it.menus.length ? it.menus[0].name : '';
    var sub = it.area + (m ? ' · ' + m : '');
    return '<div class="pp-in" data-id="' + esc(it.id) + '">' +
      '<button type="button" class="pp-x" aria-label="' + esc(it.name) + ' 요약 닫기"><svg viewBox="0 0 14 14" aria-hidden="true" focusable="false"><path d="M2 2 12 12 M12 2 2 12" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none"/></svg></button>' +
      '<b class="pp-name">' + esc(it.name) + '</b>' +
      '<span class="pp-sub">' + (isLX(it) ? '<span class="pp-tag">LX추천</span>' : '') + esc(sub) + '</span>' +
      '<button type="button" class="pp-go" aria-label="' + esc(it.name) + ' 자세히 보기">자세히 보기</button>' +
      '</div>';
  }
  function ensurePopup(){
    if (pinPopup || !mapReady) return pinPopup;
    pinPopup = L.popup({
      className: 'pin-pop',
      closeButton: false,
      autoClose: false,
      closeOnClick: false,
      closeOnEscapeKey: false,
      autoPan: true,
      autoPanPaddingTopLeft: L.point(10, 124),
      autoPanPaddingBottomRight: L.point(10, 12),
      offset: L.point(0, -43),
      minWidth: 232,
      maxWidth: 232,
      maxHeight: 150,
      keyboard: false
    });
    return pinPopup;
  }
  function envSafeTop(){
    var d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top,0px)';
    document.body.appendChild(d);
    var v = parseFloat(getComputedStyle(d).paddingTop) || 0;
    document.body.removeChild(d);
    return v;
  }
  function showPinPopup(it){
    if (!it || !mapReady || !map) return;
    if (!ensurePopup()) return;
    /* 컴팩트 지도에서도 팝업이 우측 상단 컨트롤(줌 +/-·전체모드)을 가리지 않도록 팝업 상단을 그 아래(124px)로 내린다. 전체모드에서는 safe-area + 160px */
    pinPopup.options.autoPanPaddingTopLeft = L.point(10, fsOn ? (160 + envSafeTop()) : 124);
    pinPopup.options.autoPanPaddingBottomRight = L.point(10, 12);
    var html = popupHtml(it);
    if (pinPopup.isOpen()){
      pinPopup.setContent(html);
      pinPopup.setLatLng([it.lat, it.lng]);
      pinPopup.update();
    } else {
      pinPopup.setLatLng([it.lat, it.lng]).setContent(html);
      map.openPopup(pinPopup);
    }
    els.mapWrap.classList.add('pop-on');
  }
  function hidePinPopup(){
    if (els.mapWrap) els.mapWrap.classList.remove('pop-on');
    if (map && pinPopup && pinPopup.isOpen && pinPopup.isOpen()) map.closePopup(pinPopup);
  }
  function openDetail(){
    if (!state.sel) return;
    hidePinPopup();
    if (els.sheetDim){
      els.sheetDim.hidden = false;
      requestAnimationFrame(function(){ if (!els.sheetDim.hidden) els.sheetDim.classList.add('on'); });
    }
    els.foodSheet.classList.add('open');
    els.foodSheet.setAttribute('aria-hidden', 'false');
    els.foodSheet.scrollTop = 0;
  }
  function hideDetail(){
    els.foodSheet.classList.remove('open');
    els.foodSheet.setAttribute('aria-hidden', 'true');
    els.foodSheet.style.transition = '';
    els.foodSheet.style.transform = '';
    if (els.sheetDim){ els.sheetDim.classList.remove('on'); els.sheetDim.hidden = true; }
  }
  function closeDetail(){
    if (!els.foodSheet.classList.contains('open')) return;
    hideDetail();
    if (state.sel) showPinPopup(ITEM_BY[state.sel]);
  }

  function openItem(id, opts){
    var it = ITEM_BY[id]; if (!it) return false;
    opts = opts || {};
    if (!matches(it)){
      state.region = 'all'; state.cat = 'all'; state.q = '';
      var src = itemSrc(it);
      if (src === 'cafe') state.cafe = true; else if (src === 'lx') state.lx = true; else state.heritage = true;
      if (els.foodSearch) els.foodSearch.value = '';
      if (els.foodSearchClear) els.foodSearchClear.classList.remove('on');
      syncChips(); syncToggles(); updateLodging();
    }
    state.sel = id;
    var vis = visibleItems(), idx = -1;
    for (var i = 0; i < vis.length; i++){ if (vis[i].id === id){ idx = i; break; } }
    if (idx >= chunkLimit) chunkLimit = (Math.floor(idx / CHUNK) + 1) * CHUNK;
    renderSheet(it);
    hideDetail();
    if (!opts.popup) hidePinPopup();
    updateList();
    renderMarkers();
    if (mapReady){
      if (opts.popup){
        showPinPopup(it);
      } else {
        var z = 13;
        var target = pinTarget(it, z);
        if (reduceMotion) map.setView(target, z, { animate: false });
        else map.flyTo(target, z, { duration: 0.95, easeLinearity: 0.2 });
      }
    }
    try{ history.replaceState(null, '', '#food-' + id); }catch(e){}
    if (opts.scroll) scrollToMap();
    if (opts.detail) openDetail();
    return true;
  }
  function closeItem(silent){
    if (!state.sel) return;
    state.sel = null;
    hideDetail();
    hidePinPopup();
    qsa('.fcard.on', els.listBody).forEach(function(c){ c.classList.remove('on'); });
    renderMarkers();
    if (!silent) syncHash();
  }

  function resetChunk(){ chunkLimit = CHUNK; }

  function selectRegion(r){
    closeMenus();
    if (state.sel) closeItem(true);
    state.region = r;
    resetChunk();
    syncChips();
    updateList();
    renderMarkers();
    if (r === 'all') flyKorea(true);
    else flyToItems(visibleItems());
    syncHash();
  }
  function selectCat(c){
    closeMenus();
    if (state.sel) closeItem(true);
    state.cat = c;
    if (c === 'bakery') state.cafe = true;
    else if (c !== 'all' && !state.heritage && !state.lx){ state.heritage = true; state.lx = true; }
    resetChunk();
    syncChips(); syncToggles();
    updateList();
    renderMarkers();
    flyToItems(visibleItems());
    syncHash();
  }
  function setType(which, on){
    state[which] = !!on;
    if (!state.cafe && state.cat === 'bakery') state.cat = 'all';
    if (!state.heritage && !state.lx && state.cat !== 'all' && state.cat !== 'bakery') state.cat = 'all';
    if (state.sel && !matches(ITEM_BY[state.sel])) closeItem(true);
    resetChunk();
    syncChips(); syncToggles();
    updateList();
    renderMarkers();
    var vis = visibleItems();
    if (!vis.length) flyKorea(true); else flyToItems(vis);
    syncHash();
  }
  function setAllTypes(){
    if (allTypes()) return;
    state.heritage = true; state.lx = true; state.cafe = true;
    if (state.sel && !matches(ITEM_BY[state.sel])) closeItem(true);
    resetChunk();
    syncChips(); syncToggles();
    updateList();
    renderMarkers();
    var vis = visibleItems();
    if (!vis.length) flyKorea(true); else flyToItems(vis);
    syncHash();
  }
  function onSearch(){
    state.q = (els.foodSearch.value || '').trim();
    els.foodSearchClear.classList.toggle('on', !!state.q);
    resetChunk();
    updateList();
    renderMarkers();
  }
  function onSearchCommit(){
    var vis = visibleItems();
    if (!vis.length) return;
    if (vis.length <= 12) flyToItems(vis);
    openItem(vis[0].id, { fly: true, scroll: true, detail: true });
  }

  function applyHash(raw, animate){
    var h = String(raw || '').replace(/^#/, '');
    if (!h) return false;
    if (h.indexOf('food-') === 0){
      var id = h.slice(5);
      if (ITEM_BY[id]){ openItem(id, { fly: true, scroll: animate !== false, detail: true }); return true; }
      return false;
    }
    if (h === 'map' || h === 'list'){
      if (h === 'list'){ var fl = byId('foodList'); if (fl && animate !== false) fl.scrollIntoView(); }
      return true;
    }
    var m = h.match(/^([a-z]+)-([a-z]+)$/);
    if (m && (m[1] === 'all' || REG_BY[m[1]]) && (m[2] === 'all' || m[2] === 'food' || m[2] === 'lx' || m[2] === 'heritage' || m[2] === 'bakery' || CAT_BY[m[2]])){
      state.region = m[1];
      if (m[2] === 'food'){ state.cat = 'all'; state.heritage = true; state.lx = true; state.cafe = false; }
      else if (m[2] === 'lx'){ state.cat = 'all'; state.heritage = false; state.lx = true; state.cafe = false; }
      else if (m[2] === 'heritage'){ state.cat = 'all'; state.heritage = true; state.lx = false; state.cafe = false; }
      else if (m[2] === 'bakery'){ state.cat = 'bakery'; state.cafe = true; }
      else { state.cat = m[2]; if (m[2] !== 'all' && !state.heritage && !state.lx){ state.heritage = true; state.lx = true; } }
      resetChunk();
      syncChips(); syncToggles();
      updateList();
      renderMarkers();
      if (animate === false) flyKorea(false); else flyToItems(visibleItems());
      return true;
    }
    return false;
  }

  function bindEvents(){
    bindTap(els.regionMenu, '.rchip[data-region]', function(b){ setRegionMenu(false); selectRegion(b.getAttribute('data-region')); });
    bindTap(els.regionBtn, '#regionBtn', function(){ setMenu('region', !regionMenuOpen()); });
    bindTap(els.kindMenu, '#kindAll', function(){ setAllTypes(); });
    bindTap(els.kindBtn, '#kindBtn', function(){ setMenu('kind', !kindMenuOpen()); });
    bindTap(els.catMenu, '.mchip[data-cat]', function(b){ setCatMenu(false); selectCat(b.getAttribute('data-cat')); });
    bindTap(els.catBtn, '#catBtn', function(){ setMenu('cat', !catMenuOpen()); });
    function closeMenusOut(ev){
      var t = ev.target;
      if ((regionMenuOpen() || kindMenuOpen() || catMenuOpen()) && !(els.topBar && t && els.topBar.contains(t))) closeMenus();
    }
    document.addEventListener('pointerdown', closeMenusOut, true);
    document.addEventListener('mousedown', closeMenusOut, true);
    if (els.chkHeritage) els.chkHeritage.addEventListener('change', function(){ setType('heritage', els.chkHeritage.checked); });
    if (els.chkLx) els.chkLx.addEventListener('change', function(){ setType('lx', els.chkLx.checked); });
    if (els.chkCafe) els.chkCafe.addEventListener('change', function(){ setType('cafe', els.chkCafe.checked); });
    if (els.moreWrap) els.moreWrap.addEventListener('click', function(ev){
      if (!ev.target.closest || !ev.target.closest('#moreBtn')) return;
      chunkLimit += CHUNK;
      renderList();
    });
    els.fsClose.addEventListener('click', function(ev){ ev.preventDefault(); ev.stopPropagation(); closeDetail(); });
    els.foodMap.addEventListener('click', function(ev){
      var t = ev.target;
      if (!t || !t.closest) return;
      if (t.closest('.pp-x')){ ev.preventDefault(); closeItem(false); return; }
      if (t.closest('.pp-go')){ ev.preventDefault(); openDetail(); return; }
    });
    if (els.sheetDim) els.sheetDim.addEventListener('click', function(){ closeDetail(); });
    var sy = null, sdy = 0;
    els.foodSheet.addEventListener('touchstart', function(ev){
      if (ev.touches.length !== 1 || els.foodSheet.scrollTop > 0){ sy = null; return; }
      sy = ev.touches[0].clientY; sdy = 0;
    }, { passive: true });
    els.foodSheet.addEventListener('touchmove', function(ev){
      if (sy == null) return;
      var dy = ev.touches[0].clientY - sy;
      if (dy <= 0 || els.foodSheet.scrollTop > 0){ sy = null; els.foodSheet.style.transition = ''; els.foodSheet.style.transform = ''; return; }
      sdy = dy;
      els.foodSheet.style.transition = 'none';
      els.foodSheet.style.transform = 'translateY(' + dy + 'px)';
    }, { passive: true });
    function endSheetDrag(){
      if (sy == null) return;
      sy = null;
      els.foodSheet.style.transition = '';
      els.foodSheet.style.transform = '';
      if (sdy > 80) closeDetail();
      sdy = 0;
    }
    els.foodSheet.addEventListener('touchend', endSheetDrag);
    els.foodSheet.addEventListener('touchcancel', endSheetDrag);
    els.mapFs.addEventListener('click', function(ev){ ev.preventDefault(); ev.stopPropagation(); setFullscreen(!fsOn); });
    bindTap(els.mapDrag, '#mapDrag', function(){ setDragMode(!dragOn); });
    document.addEventListener('keydown', function(ev){
      if (ev.key !== 'Escape' && ev.keyCode !== 27) return;
      if (regionMenuOpen()){ setRegionMenu(false); if (els.regionBtn) els.regionBtn.focus(); return; }
      if (kindMenuOpen()){ setKindMenu(false); if (els.kindBtn) els.kindBtn.focus(); return; }
      if (catMenuOpen()){ setCatMenu(false); if (els.catBtn) els.catBtn.focus(); return; }
      if (els.foodSheet.classList.contains('open')){ closeDetail(); return; }
      if (state.sel){ closeItem(false); return; }
      if (fsOn){ setFullscreen(false); return; }
    });
    els.foodList.addEventListener('click', function(ev){
      var c = ev.target.closest ? ev.target.closest('.fcard[data-id]') : null;
      if (!c) return;
      openItem(c.getAttribute('data-id'), { fly: true, scroll: true, detail: true });
    });
    var t = null;
    els.foodSearch.addEventListener('input', function(){
      onSearch();
      clearTimeout(t);
      if (state.q.length >= 2){
        t = setTimeout(function(){
          var vis = visibleItems();
          if (vis.length && vis.length <= 12) flyToItems(vis);
        }, 380);
      }
    });
    els.foodSearch.addEventListener('keydown', function(ev){
      if (ev.key === 'Enter'){ ev.preventDefault(); onSearchCommit(); }
    });
    els.foodSearchClear.addEventListener('click', function(){
      els.foodSearch.value = ''; onSearch(); els.foodSearch.focus();
      if (state.sel) closeItem(false);
      flyKorea(true);
    });
    bindTap(els.filterBar, '#filterReset', function(){ resetFilters(); });
    bindTap(els.emptyMsg, '#emptyReset', function(){ resetFilters(); });
    window.addEventListener('hashchange', function(){ applyHash(location.hash, true); });
  }

  function buildCatMenu(){
    var menu = els.catMenu || byId('catMenu'); if (!menu) return;
    menu.innerHTML = '<button type="button" class="mchip" data-cat="all" aria-pressed="true"><span class="mtx">전체</span><span class="mn">1000</span></button>' +
      DATA.cats.map(function(c){
        return '<button type="button" class="mchip" data-cat="' + esc(c.id) + '" aria-pressed="false">' + catGlyphSvg(c.id, 'mg') + '<span class="mtx">' + esc(c.name) + '</span><span class="mn">0</span></button>';
      }).join('');
  }
  function start(){
    ITEM_BY = {}; CAT_BY = {}; REG_BY = {};
    DATA.items.forEach(function(it){ ITEM_BY[it.id] = it; });
    DATA.cats.forEach(function(c){ CAT_BY[c.id] = c; });
    DATA.regions.forEach(function(r){ REG_BY[r.id] = r; });
    cacheEls();
    buildCatMenu();
    els.mchips = qsa('.mchip[data-cat]');
    bindEvents();
    syncToggles();
    updateList();
    syncChips();
    initMap();
    updateLodging();
    var h = String(location.hash || '').replace(/^#/, '');
    if (h) applyHash(location.hash, false);
  }

  function showDataError(){
    var fb = els.mapFallback || byId('mapFallback');
    if (fb){ fb.hidden = false; fb.textContent = '지도 데이터를 불러오지 못했어요 — 잠시 후 새로고침해 주세요.'; }
    var lb = byId('listBody');
    if (lb) lb.innerHTML = '<p class="empty">가게 목록을 불러오지 못했어요 — 잠시 후 새로고침해 주세요.</p>';
  }

  function boot(){
    if (!window.fetch){ showDataError(); return; }
    fetch(DATA_URL).then(function(r){ return r.ok ? r.json() : null; }).then(function(d){
      if (d && d.items && d.items.length >= 50){ DATA = d; start(); }
      else showDataError();
    }).catch(showDataError);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

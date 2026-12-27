(function () {
  'use strict';
  var WEATHERS = [
    { id: 'sun', label: '晴', svg: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2 12h2.2M19.8 12H22M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/>' },
    { id: 'cloud', label: '多云', svg: '<path d="M7.1 18.2h9.8a3.7 3.7 0 0 0 .6-7.35 5.5 5.5 0 0 0-10.6-1.4 4.2 4.2 0 0 0 .2 8.75Z"/>' },
    { id: 'rain', label: '雨', svg: '<path d="M7.1 15.2h9.8a3.5 3.5 0 0 0 .6-6.95 5.4 5.4 0 0 0-10.5-1.4 4.1 4.1 0 0 0 .1 8.35Z"/><path d="M8.5 18.2l-.8 2M12.3 18.2l-.8 2M16.1 18.2l-.8 2"/>' },
    { id: 'snow', label: '雪', svg: '<path d="M7.1 15.2h9.8a3.5 3.5 0 0 0 .6-6.95 5.4 5.4 0 0 0-10.5-1.4 4.1 4.1 0 0 0 .1 8.35Z"/><path d="M8.5 19h.01M12 20.2h.01M15.5 19h.01"/>' },
    { id: 'fog', label: '雾', svg: '<path d="M4 8.5h16M6 12h13M4 15.5h15M8 19h10"/>' },
    { id: 'wind', label: '风', svg: '<path d="M3 8h11a2.7 2.7 0 1 0-2.7-2.7M3 12h16a2.7 2.7 0 1 1-2.7 2.7M3 16h7"/>' }
  ];
  function get(id) { for (var i = 0; i < WEATHERS.length; i++) if (WEATHERS[i].id === id) return WEATHERS[i]; return null; }
  window.AfterglowMood = {
    list: WEATHERS,
    get: get,
    label: function (id) { var w = get(id); return w ? w.label : ''; },
    svg: function (id, cls) { var w = get(id); return w ? '<svg class="' + (cls || 'weather-icon') + '" viewBox="0 0 24 24" aria-hidden="true">' + w.svg + '</svg>' : ''; }
  };
})();

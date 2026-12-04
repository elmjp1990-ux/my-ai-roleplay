(function (global) {
  'use strict';

  const taipeiSunTimes2025 = (month, day) => {
    const date = new Date(Date.UTC(2025, month - 1, day));
    const n = Math.floor((date - Date.UTC(2025, 0, 0)) / 86400000);
    const lat = 25.033, lon = 121.5654, zenith = 90.833;
    const decl = 0.006918 - 0.399912 * Math.cos(2 * Math.PI * n / 365) + 0.070257 * Math.sin(2 * Math.PI * n / 365) - 0.006758 * Math.cos(4 * Math.PI * n / 365) + 0.000907 * Math.sin(4 * Math.PI * n / 365) - 0.002697 * Math.cos(6 * Math.PI * n / 365) + 0.00148 * Math.sin(6 * Math.PI * n / 365);
    const cosH = (Math.cos(zenith * Math.PI / 180) - Math.sin(lat * Math.PI / 180) * Math.sin(decl)) / (Math.cos(lat * Math.PI / 180) * Math.cos(decl));
    const ha = Math.acos(Math.max(-1, Math.min(1, cosH))) * 180 / Math.PI;
    const solarNoon = 12 - lon / 15 + 8;
    return { sunrise: solarNoon - ha / 15, sunset: solarNoon + ha / 15 };
  };

  const start = ({ $, stage, world }) => {
    let activeMapImage = '';
    let stopped = false;
    const applyCityMapImage = mapImage => {
      if (stopped || activeMapImage === mapImage) return;
      activeMapImage = mapImage;
      const image = new Image();
      image.onload = () => {
        if (stopped || activeMapImage !== mapImage) return;
        world.style.backgroundImage = 'url("' + mapImage + '")';
        world.style.filter = 'none';
        stage.classList.remove('is-loading');
        document.documentElement.classList.remove('city-map-boot');
      };
      image.onerror = () => {
        if (stopped || activeMapImage !== mapImage) return;
        stage.style.backgroundColor = '#18253e';
        stage.classList.remove('is-loading');
        document.documentElement.classList.remove('city-map-boot');
      };
      image.src = mapImage;
    };
    const update = () => {
      if (stopped || !stage.isConnected) return;
      const date = new Date();
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false
      }).formatToParts(date);
      const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
      const month = Number(values.month), day = Number(values.day);
      const minuteOfDay = (Number(values.hour) % 24) * 60 + Number(values.minute);
      const sun = taipeiSunTimes2025(month, day);
      const sunrise = Math.round(sun.sunrise * 60), sunset = Math.round(sun.sunset * 60);
      const isDay = minuteOfDay >= sunrise && minuteOfDay < sunset;
      const dateLabel = $('cityMapDate');
      if (dateLabel) {
        dateLabel.textContent = new Intl.DateTimeFormat('zh-TW', {
          timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', weekday: 'short',
          hour: '2-digit', minute: '2-digit', hour12: false
        }).format(date);
      }
      const mapImage = isDay
        ? './encounter-default-scene.webp'
        : 'https://raw.githubusercontent.com/elmjp1990-ux/my-ai-roleplay/main/Add_nighttime_lighting_to_buildings_2K_20261027142959%20(1).webp';
      stage.style.backgroundColor = isDay ? '#b9d9c5' : '#18253e';
      stage.style.backgroundImage = 'none';
      applyCityMapImage(mapImage);
    };

    update();
    const clock = setInterval(update, 30000);
    const onVisibilityChange = () => { if (!document.hidden) update(); };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stopped = true;
      clearInterval(clock);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  };

  global.PoyozzCityMapClock = Object.freeze({ start });
})(window);

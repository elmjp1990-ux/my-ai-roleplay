'use strict';
(() => {
  const escapeHtml = value => String(value ?? '—').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  function renderDataset(container, rows, title) {
    const safeRows = Array.isArray(rows) ? rows : [];
    container.innerHTML = '';
    const toolbar = document.createElement('div');
    toolbar.className = 'admin-data-toolbar';
    toolbar.innerHTML = '<label class="admin-search-label">搜尋資料<input class="admin-search" type="search" placeholder="輸入名稱、ID、狀態或關鍵字"></label><div class="admin-data-actions"><span class="admin-row-count"></span><button class="secondary-button admin-export" type="button">匯出 CSV</button></div>';
    const tableWrap = document.createElement('div');
    tableWrap.className = 'admin-table-wrap';
    const pager = document.createElement('div');
    pager.className = 'admin-pager';
    pager.innerHTML = '<button class="secondary-button admin-prev" type="button">上一頁</button><span class="admin-page-label"></span><button class="secondary-button admin-next" type="button">下一頁</button>';
    container.append(toolbar, tableWrap, pager);
    const search = toolbar.querySelector('.admin-search');
    const count = toolbar.querySelector('.admin-row-count');
    const exportButton = toolbar.querySelector('.admin-export');
    const prev = pager.querySelector('.admin-prev');
    const next = pager.querySelector('.admin-next');
    const pageLabel = pager.querySelector('.admin-page-label');
    const pageSize = 20;
    let page = 0;
    let filtered = safeRows.slice();
    const columns = safeRows.length ? Object.keys(safeRows[0]) : [];
    const csvValue = value => {
      let text = typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '');
      if (/^[=+@-]/.test(text)) text = "'" + text;
      return '"' + text.replace(/"/g, '""') + '"';
    };
    const render = () => {
      const query = search.value.trim().toLocaleLowerCase();
      filtered = !query ? safeRows.slice() : safeRows.filter(row => JSON.stringify(row).toLocaleLowerCase().includes(query));
      const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
      page = Math.min(page, pageCount - 1);
      const visible = filtered.slice(page * pageSize, (page + 1) * pageSize);
      count.textContent = filtered.length + ' 筆符合 · 共 ' + safeRows.length + ' 筆';
      pageLabel.textContent = '第 ' + (page + 1) + ' / ' + pageCount + ' 頁';
      prev.disabled = page <= 0;
      next.disabled = page >= pageCount - 1;
      if (!visible.length) {
        tableWrap.innerHTML = '<p class="muted">找不到符合條件的資料。</p>';
        return;
      }
      const head = columns.map(key => '<th scope="col">' + escapeHtml(key) + '</th>').join('');
      const body = visible.map(row => '<tr>' + columns.map(key => {
        const value = row[key];
        const display = value && typeof value === 'object' ? JSON.stringify(value) : value;
        return '<td>' + escapeHtml(display) + '</td>';
      }).join('') + '<td><details class="admin-row-detail"><summary>詳細</summary><pre>' + escapeHtml(JSON.stringify(row, null, 2)) + '</pre></details></td></tr>').join('');
      tableWrap.innerHTML = '<table class="admin-data-table"><thead><tr>' + head + '<th scope="col">檢視</th></tr></thead><tbody>' + body + '</tbody></table>';
    };
    search.addEventListener('input', () => { page = 0; render(); });
    prev.addEventListener('click', () => { page = Math.max(0, page - 1); render(); });
    next.addEventListener('click', () => { page += 1; render(); });
    exportButton.addEventListener('click', () => {
      const csv = [columns.map(csvValue).join(','), ...filtered.map(row => columns.map(key => csvValue(row[key])).join(','))].join('\r\n');
      const blob = new Blob(['\uFEFF' + csv], {type:'text/csv;charset=utf-8'});
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'poyozz-admin-' + String(title || 'data').replace(/[^\w\u4e00-\u9fff-]/g, '-') + '.csv';
      link.click();
      URL.revokeObjectURL(url);
    });
    render();
  }
  function renderTabbedDatasets(container, sections) {
    container.innerHTML = '<div class="inner-tabs" role="tablist" aria-label="資料分類">' + sections.map((section,index) => '<button class="inner-tab'+(index===0?' active':'')+'" type="button" role="tab" aria-selected="'+(index===0?'true':'false')+'" data-tab-index="'+index+'">'+section.label+'</button>').join('') + '</div><div class="inner-tab-panels">'+sections.map((section,index) => '<section class="inner-tab-panel" role="tabpanel"'+(index===0?'':' hidden')+'></section>').join('')+'</div>';
    const panels = container.querySelectorAll('.inner-tab-panel');
    sections.forEach((section,index) => { if(typeof section.render==='function') section.render(panels[index]); else renderDataset(panels[index],section.rows,section.name); });
    container.querySelectorAll('.inner-tab').forEach(button => button.addEventListener('click',() => {
      const selected = Number(button.dataset.tabIndex);
      container.querySelectorAll('.inner-tab').forEach((tab,i) => { const active=i===selected; tab.classList.toggle('active',active); tab.setAttribute('aria-selected',active?'true':'false'); });
      panels.forEach((panel,i) => { panel.hidden=i!==selected; });
    }));
  }
  window.POYOZZAdminTables = { renderDataset, renderTabbedDatasets };
})();

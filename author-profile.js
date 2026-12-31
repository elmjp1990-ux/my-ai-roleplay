/* POYOZZ author profile presentation module.
 * Auth, route state, Supabase access, and rendering helpers remain app-owned.
 */
(function (global) {
  'use strict';

  const authorPages = new Map();
  const MAX_AUTHOR_PAGES = 8;

  function pageFor(authorId, pagination) {
    let page = authorPages.get(authorId);
    if (page) authorPages.delete(authorId);
    else page = pagination.createState('authorCharacters', { characters: [], loaded: false });
    authorPages.set(authorId, page);
    while (authorPages.size > MAX_AUTHOR_PAGES) {
      const oldestId = authorPages.keys().next().value;
      authorPages.get(oldestId)?.dispose();
      authorPages.delete(oldestId);
    }
    return page;
  }

  async function loadAuthorCharacters(authorId, page, dependencies) {
    if (page.loading || !page.hasMore) return;
    if (typeof dependencies.loadAuthorCharacterPage !== 'function') return;
    const requestId = page.beginRequest();
    try {
      const result = await dependencies.loadAuthorCharacterPage(authorId, page.offset);
      if (!page.isRequestCurrent(requestId)) return;
      const mapped = Array.isArray(result?.items) ? result.items : [];
      page.characters = dependencies.PoyozzListPagination.mergeUnique(
        page.characters, mapped, character => character.id
      );
      dependencies.state.characters = dependencies.PoyozzListPagination.mergeUnique(
        dependencies.state.characters, mapped, character => character.id
      );
      page.offset += mapped.length;
      page.hasMore = result?.hasMore === true;
      page.loaded = true;
    } catch (error) {
      page.error = error;
      throw error;
    } finally {
      if (page.isRequestCurrent(requestId)) page.loading = false;
    }
  }

  global.PoyozzAuthorProfile = Object.freeze({
    render(dependencies) {
      const {
        route, state, currentUser, author, isUuid, getSupabaseClient,
        publicAuthorProfileLoaded, hydratePublicAuthorProfile,
        $, e, avatar, card, refreshAuthorFollowState, PoyozzListPagination,
        rerender
      } = dependencies;
      const authorId = route.id;
      const a = author(authorId);
      const needsPublicProfile = !!(getSupabaseClient() && isUuid(authorId) && !publicAuthorProfileLoaded.has(authorId));
      if (needsPublicProfile) void hydratePublicAuthorProfile(authorId);
      const following = state.following.includes(a.uid);
      const page = pageFor(authorId, PoyozzListPagination);
      if(!page.loaded&&typeof dependencies.loadAuthorCharacterPage!=='function'){
        page.characters=state.characters.filter(character=>
          character.visibility==='public'&&character.authorId===authorId&&
          !String(character.id).startsWith('seed-')&&character.cloudPublic!==false&&character.localOnly!==true
        );
        page.loaded=true;page.hasMore=false;
      }

      const renderPage = () => {
        if (route.page !== 'author' || route.id !== authorId) return;
        page.observer?.disconnect();
        const list = page.characters;
        $('view').innerHTML = `
          <div class="stack">
            <section class="panel stack">
              <div class="row">${avatar(a)}
                <div><h1 style="margin:0">@${e(a.nickname)}</h1>
                  <p class="small muted" style="margin:6px 0">UID：${e(a.uid)}</p>
                </div>
              </div>
              <p class="prose muted bio-scroll">${e(a.bio || '尚未填寫簡介')}</p>
              <div class="row between wrap">
                <strong id="authorFollowerCount">粉絲 ${Number(a.fans || 0)}</strong>
                <div class="row">
                  ${currentUser()?.uid !== a.uid ? `<button data-action="follow"
                    data-id="${e(a.uid)}">${following ? '已追蹤' : '追蹤'}</button>` : ''}
                  <button data-action="share" data-kind="author" data-id="${e(a.uid)}"><svg class="poyozz-share-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m-5 5 5-5 5 5M5 13v7h14v-7"/></svg> 分享</button>
                </div>
              </div>
            </section>
            <h2>公開角色</h2>
            <div class="grid" id="authorCharacterGrid">${list.map(character => card(character)).join('') ||
              (page.loaded ? '<div class="empty">目前沒有公開角色。</div>' : '<div class="empty">正在載入公開角色…</div>')}</div>
            ${page.hasMore ? '<div id="authorCharacterSentinel" class="small muted" style="text-align:center;padding:12px">繼續往下滑動，載入更多角色…</div>' : ''}
          </div>`;
        const sentinel = $('authorCharacterSentinel');
        if (sentinel && !page.loading) {
          page.observer?.disconnect();
          page.observer = PoyozzListPagination.observeEnd(sentinel, async () => {
            if (route.page !== 'author' || route.id !== authorId) return;
            try {
              await loadAuthorCharacters(authorId, page, dependencies);
              if (route.page === 'author' && route.id === authorId) rerender();
            } catch (error) {
              console.warn('作者公開角色載入失敗：', error?.message || error);
            }
          });
        }
      };

      renderPage();
      if (!page.loaded && !page.loading && typeof dependencies.loadAuthorCharacterPage==='function') {
        void loadAuthorCharacters(authorId, page, dependencies).then(() => {
          if (route.page === 'author' && route.id === authorId) rerender();
        }).catch(error => {
          console.warn('作者公開角色載入失敗：', error?.message || error);
          if (route.page === 'author' && route.id === authorId) {
            const grid = $('authorCharacterGrid');
            if (grid) grid.innerHTML = '<div class="empty">公開角色載入失敗，請稍後再試。</div>';
          }
        });
      }
      if (!needsPublicProfile) void refreshAuthorFollowState(a.uid);
    }
  });
})(window);

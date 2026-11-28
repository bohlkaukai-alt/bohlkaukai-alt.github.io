// ---------- FAVORITEN / JOB-LIKES ----------
let favoritesUnsubscribe = null;
let favoriteLikeListener = null;
let mfKnownLikeIds = null;

function mfFavKey() {
    return currentUser ? `mf_favorites_${currentUser.uid}` : 'mf_favorites_guest';
}
function mfGetFavorites() {
    try {
        const list = JSON.parse(localStorage.getItem(mfFavKey()) || '[]');
        return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
}
function mfSaveFavorites(list) {
    try { localStorage.setItem(mfFavKey(), JSON.stringify(list)); } catch (e) {}
}
function mfIsFavorite(jobId) {
    return mfGetFavorites().some(f => String(f.id) === String(jobId));
}
function mfDisplayName() {
    return currentUser?.name || currentUser?.email || 'Jemand';
}
// Name immer aus dem echten Benutzerprofil holen – nicht aus einem zwischengespeicherten Wert.
async function mfResolveLikerName(uid, fallback) {
    if (!uid || !db) return fallback || 'Jemand';
    try {
        const snap = await db.collection('users').doc(uid).get().catch(() => null);
        const data = snap && snap.exists ? snap.data() : null;
        if (data && data.name) return data.name;
    } catch (e) {}
    return fallback || 'Jemand';
}
function mfFavoriteHeartHtml(jobId, job) {
    const liked = mfIsFavorite(jobId);
    return `<button class="fav-heart ${liked ? 'liked' : ''}" data-id="${escapeHtml(jobId)}"
        data-title="${escapeHtml(job?.title || '')}"
        data-owner="${escapeHtml(job?.createdBy || '')}"
        data-owner-name="${escapeHtml(job?.creatorName || '')}"
        data-category="${escapeHtml(job?.category || '')}"
        data-location="${escapeHtml(job?.location || '')}"
        data-payment="${escapeHtml(job?.payment || '')}"
        onclick="event.stopPropagation(); toggleFavorite(this)"
        aria-label="${liked ? 'Favorit entfernen' : 'Zu Favoriten hinzufügen'}"
        title="${liked ? 'Favorit entfernen' : 'Zu Favoriten hinzufügen'}">
        <span class="material-icons">${liked ? 'favorite' : 'favorite_border'}</span>
    </button>`;
}

async function toggleFavorite(btn) {
    if (!requireAuth('Minijobs zu favorisieren')) return;
    const jobId = btn?.dataset?.id;
    if (!jobId) return;
    const favorites = mfGetFavorites();
    const index = favorites.findIndex(f => String(f.id) === String(jobId));
    const isLiked = index !== -1;

    if (isLiked) {
        favorites.splice(index, 1);
        mfSaveFavorites(favorites);
        btn.classList.remove('liked');
        btn.querySelector('.material-icons').textContent = 'favorite_border';
        btn.setAttribute('aria-label', 'Zu Favoriten hinzufügen');
        btn.setAttribute('title', 'Zu Favoriten hinzufügen');
        showToast('Aus Favoriten entfernt');
        if (typeof refreshFavoriteCounts === 'function') refreshFavoriteCounts();
        try {
            const ownerId = btn.dataset.owner || '';
            const update = { active: false };
            if (ownerId) update[`unreadCounts.${ownerId}`] = 0;
            await db.collection('chats').doc(`fav_${jobId}_${currentUser.uid}`).update(update).catch(() => {});
        } catch (e) { console.warn('Like konnte nicht entfernt werden:', e); }
        return;
    }

    const job = {
        id: jobId,
        title: btn.dataset.title || '',
        category: btn.dataset.category || '',
        location: btn.dataset.location || '',
        payment: btn.dataset.payment || '',
        creatorName: btn.dataset.ownerName || '',
        createdBy: btn.dataset.owner || '',
        likedAt: Date.now()
    };
    favorites.unshift(job);
    mfSaveFavorites(favorites);
    btn.classList.add('liked');
    btn.querySelector('.material-icons').textContent = 'favorite';
    btn.setAttribute('aria-label', 'Favorit entfernen');
    btn.setAttribute('title', 'Favorit entfernen');
    showToast('Zu Favoriten hinzugefügt');
    if (typeof refreshFavoriteCounts === 'function') refreshFavoriteCounts();

    const name = await mfResolveLikerName(currentUser.uid, mfDisplayName());
    const likeRef = db.collection('chats').doc(`fav_${jobId}_${currentUser.uid}`);
    try {
        const existing = await likeRef.get().catch(() => null);
        if (job.createdBy && job.createdBy !== currentUser.uid) {
            const text = `${name} hat deinen Minijob „${job.title}“ geliked.`;
            if (!existing || !existing.exists) {
                await likeRef.set({
                    type: 'favorite',
                    active: true,
                    jobId,
                    jobTitle: job.title,
                    ownerId: job.createdBy,
                    likerId: currentUser.uid,
                    likerUid: currentUser.uid,
                    likerName: name,
                    text,
                    lastMessage: text,
                    participants: [currentUser.uid, job.createdBy].sort(),
                    participantsKey: [currentUser.uid, job.createdBy].sort().join('_'),
                    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
                    unreadCounts: { [job.createdBy]: 1 }
                });
            } else if (existing.data() && existing.data().active === false) {
                await likeRef.update({
                    active: true,
                    jobId,
                    jobTitle: job.title,
                    ownerId: job.createdBy,
                    likerId: currentUser.uid,
                    likerUid: currentUser.uid,
                    likerName: name,
                    text,
                    lastMessage: text,
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
                    [`unreadCounts.${job.createdBy}`]: firebase.firestore.FieldValue.increment(1)
                });
            }
        }
    } catch (e) {
        console.warn('Benachrichtigung an den Job-Ersteller konnte nicht gespeichert werden:', e);
    }
}

// ---------- EIGENE FAVORITEN-SEITE ----------
function showFavoritesScreen() {
    updateHeader('favorites');
    const main = document.getElementById('main-content');
    main.innerHTML = '<div class="spinner"></div>';
    const favorites = mfGetFavorites();
    if (!favorites.length) {
        main.innerHTML = `<div class="empty-state">Noch keine Favoriten. Tippe bei einem Minijob auf das Herz ❤️, um ihn hier zu speichern.</div>`;
        return;
    }
    main.innerHTML = `<div class="favorites-page">
        <p class="small-muted" style="padding:0 14px">Deine gespeicherten Minijobs (${favorites.length})</p>
        <div id="jobs-list">${favorites.map(j => `
            <div class="card" onclick="navigateTo('job-detail','${escapeJs(j.id)}')">
                <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
                    <strong>${escapeHtml(j.title || 'Minijob')}</strong>
                    ${mfFavoriteHeartHtml(j.id, j)}
                </div>
                <div class="badge-line"><span class="job-category">${escapeHtml(j.category || '')}</span></div>
                <p class="small-muted">📍 ${escapeHtml(j.location || '')}${j.payment ? ' · 💰 ' + formatPayment(j.payment) : ''}</p>
                <p class="small-muted">Von: ${escapeHtml(j.creatorName || 'Unbekannt')}</p>
            </div>`).join('')}</div>
    </div>`;
}
function refreshFavoriteCounts() {
    document.querySelectorAll('[data-fav-count]').forEach(el => {
        el.textContent = String(mfGetFavorites().length);
    });
}

// ---------- LIKES-BENACHRICHTIGUNGEN (IM CHAT-BEREICH) ----------
function mfPermissionMarkup() {
    if (typeof Notification === 'undefined' || Notification.permission === 'granted') return '';
    if (Notification.permission === 'denied') {
        return '<div class="settings-item" style="cursor:auto"><span>Benachrichtigungen sind im Browser blockiert</span><span>🔕</span></div>';
    }
    return '<button class="btn btn-outline" style="margin:8px 14px;width:calc(100% - 28px)" onclick="mfAskNotificationPermission()">🔔 Benachrichtigungen aktivieren</button>';
}
async function mfAskNotificationPermission() {
    if (typeof Notification === 'undefined') { showToast('Benachrichtigungen werden von diesem Browser nicht unterstützt'); return; }
    try {
        const result = await Notification.requestPermission();
        showToast(result === 'granted' ? 'Benachrichtigungen aktiviert' : 'Benachrichtigungen nicht aktiviert');
        const area = document.getElementById('mf-permission-area');
        if (area) area.innerHTML = mfPermissionMarkup();
    } catch (e) { showToast('Benachrichtigungen konnten nicht aktiviert werden'); }
}
async function mfShowLikeNotification(likerName, jobTitle) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (document.visibilityState === 'visible') return;
    const body = `${likerName} hat deinen Minijob „${jobTitle || ''}“ geliked.`;
    try {
        const reg = await navigator.serviceWorker?.ready;
        if (reg && reg.showNotification) {
            await reg.showNotification('MiniJob Finder · Neuer Favorit', { body, tag: 'mf-job-like', icon: 'assets/img/logo.png' });
        } else {
            new Notification('MiniJob Finder · Neuer Favorit', { body, tag: 'mf-job-like' });
        }
    } catch (e) {
        try { new Notification('MiniJob Finder · Neuer Favorit', { body }); } catch (err) {}
    }
}
async function mfMarkLikeRead(likeId) {
    try {
        await db.collection('chats').doc(likeId).update({
            [`unreadCounts.${currentUser.uid}`]: 0
        });
    } catch (e) {}
}
function mfStartLikeListener() {
    if (favoriteLikeListener) { favoriteLikeListener(); favoriteLikeListener = null; }
    if (!currentUser || !db) return;
    favoriteLikeListener = db.collection('chats').where('participants', 'array-contains', currentUser.uid)
        .onSnapshot(async snap => {
            const ids = snap.docs.filter(d => d.data().type === 'favorite' && d.data().active !== false && d.data().ownerId === currentUser.uid).map(d => d.id);
            if (mfKnownLikeIds) {
                for (const change of snap.docChanges()) {
                    const data = change.doc.data();
                    if (change.type === 'added' && data.type === 'favorite' && data.active !== false && data.ownerId === currentUser.uid && !mfKnownLikeIds.includes(change.doc.id)) {
                        const who = await mfResolveLikerName(data.likerId || data.likerUid, data.likerName);
                        mfShowLikeNotification(who, data.jobTitle || '');
                    }
                }
            }
            mfKnownLikeIds = ids;
        }, () => { mfKnownLikeIds = []; });
}
function showFavoriteNotifications() {
    updateHeader('chats');
    qSetChatPageClass('chats');
    chatTab = 'favorites';
    const main = document.getElementById('main-content');
    main.innerHTML = chatTabsMarkup() + '<div class="spinner"></div><div id="mf-permission-area">' + mfPermissionMarkup() + '</div>';
    if (favoritesUnsubscribe) { favoritesUnsubscribe(); favoritesUnsubscribe = null; }
    favoritesUnsubscribe = db.collection('chats')
        .where('participants', 'array-contains', currentUser.uid)
        .onSnapshot(async snap => {
            const area = document.getElementById('mf-permission-area');
            if (area) area.innerHTML = mfPermissionMarkup();
            const likes = snap.docs.filter(d => d.data().type === 'favorite' && d.data().active !== false && d.data().ownerId === currentUser.uid);
            if (!likes.length) {
                main.innerHTML = chatTabsMarkup() + `<div id="mf-permission-area">${mfPermissionMarkup()}</div><div class="empty-state">Noch keine Favoriten-Benachrichtigungen. Wenn jemand deinen Minijob liket, erscheint es hier.</div>`;
                return;
            }
            const rows = await Promise.all(likes
                .sort((a, b) => qTimestampMs(b.data().createdAt) - qTimestampMs(a.data().createdAt))
                .map(async d => {
                    const like = d.data();
                    const name = await mfResolveLikerName(like.likerId || like.likerUid, like.likerName);
                    const text = `${name} hat deinen Minijob „${like.jobTitle || ''}“ geliked.`;
                    const unread = Number(like.unreadCounts?.[currentUser.uid] || 0);
                    const initial = escapeHtml((name || 'J').charAt(0).toUpperCase());
                    return `<div class="card chat-row ${unread ? 'pinned' : ''}" onclick="mfOpenLike('${d.id}','${escapeJs(like.jobId || '')}')">
                        <div class="chat-avatar" style="background:#EF4444">${initial}</div>
                        <div class="chat-row-main">
                            <div class="chat-title-line"><strong>${escapeHtml(name)}</strong> ${unread ? '<b class="nav-badge">Neu</b>' : ''}</div>
                            <p class="small-muted">${escapeHtml(text)}</p>
                            <p class="small-muted">📌 ${escapeHtml(like.jobTitle || '')}</p>
                        </div>
                        <div class="chat-row-side"><span>${formatRelative(like.createdAt)}</span></div>
                    </div>`;
                }));
            main.innerHTML = chatTabsMarkup() + `<div id="mf-permission-area">${mfPermissionMarkup()}</div><div class="chat-list-page">${rows.join('')}</div>`;
        }, err => {
            main.innerHTML = chatTabsMarkup() + `<div class="empty-state">Fehler: ${escapeHtml(err.message)}</div>`;
        });
}
async function mfOpenLike(likeId, jobId) {
    await mfMarkLikeRead(likeId);
    if (jobId) navigateTo('job-detail', jobId);
}

// Wird von quality.js aufgerufen (Chat-Tabs).
let chatTab = 'chats';
function chatTabsMarkup() {
    const admin = isAdminAccount();
    return `<div class="admin-tabs">
        <button class="admin-tab ${chatTab === 'chats' ? 'active' : ''}" data-tab="chats" onclick="switchChatTab('chats')">💬 Chats</button>
        <button class="admin-tab ${chatTab === 'favorites' ? 'active' : ''}" data-tab="favorites" onclick="switchChatTab('favorites')">❤️ Favoriten</button>
        ${admin ? `<button class="admin-tab ${chatTab === 'feedback' ? 'active' : ''}" data-tab="feedback" onclick="switchChatTab('feedback')">📋 Feedback</button>` : ''}
    </div>`;
}
function switchChatTab(tab) {
    chatTab = tab;
    if (tab === 'favorites') showFavoriteNotifications();
    else if (tab === 'feedback') showAdminFeedbackList();
    else showChatsScreen();
}

// Auto-Start der Benachrichtigungen nach Login.
if (typeof afterSuccessfulAuth === 'function' && !afterSuccessfulAuth.__mfFavWrapped) {
    const oldAfterAuth = afterSuccessfulAuth;
    afterSuccessfulAuth = function () {
        oldAfterAuth();
        mfKnownLikeIds = null;
        mfStartLikeListener();
        refreshFavoriteCounts();
    };
    afterSuccessfulAuth.__mfFavWrapped = true;
}
if (typeof cleanupListeners === 'function' && !cleanupListeners.__mfFavWrapped) {
    const oldCleanup = cleanupListeners;
    cleanupListeners = function () {
        oldCleanup();
        if (favoritesUnsubscribe) { favoritesUnsubscribe(); favoritesUnsubscribe = null; }
    };
    cleanupListeners.__mfFavWrapped = true;
}

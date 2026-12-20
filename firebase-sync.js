// 🔥 Firebase Synchronization Module - Modular SDK
import { app, auth, db, onAuthStateChanged, hasFirebaseConfig } from './firebase-config.js';
import { isMeaningfulData } from './scripts/data-safety.js';
import { signInWithPopup, GoogleAuthProvider, signOut } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-auth.js";
import { doc, getDoc, setDoc, onSnapshot, serverTimestamp } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-firestore.js";

let currentUser = null;
let unsubscribeSnapshot = null;
let authStateInitialized = false;
const FIRESTORE_DATA_MAX_BYTES = 900 * 1024;

window.firebaseCurrentUser = null;
window.firebaseRealtimeSyncActive = false;
window.firebaseLastError = null;
window.firebaseLastWriteAttempt = null;
window.firebaseLastReadAttempt = null;
window.firebaseSyncPausedReason = null;
let syncInFlight = null;

function isBrowserOffline() {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function updateSyncStatus(status, message, icon) {
    if (isBrowserOffline() && status !== 'error') {
        status = 'syncing';
        message = 'Oczekiwanie na połączenie';
        icon = '📴';
    }
    const syncStatus = document.getElementById('syncStatus');
    const syncStatusIcon = document.getElementById('syncStatusIcon');
    const syncStatusText = document.getElementById('syncStatusText');
    if (syncStatus && syncStatusIcon && syncStatusText) {
        syncStatus.style.display = 'flex';
        syncStatus.style.alignItems = 'center';
        syncStatus.style.gap = '0.5rem';
        syncStatusIcon.textContent = icon;
        syncStatusText.textContent = message;
        if (status === 'connected') { syncStatus.style.background = '#d4edda'; syncStatus.style.color = '#155724'; }
        else if (status === 'error') { syncStatus.style.background = '#f8d7da'; syncStatus.style.color = '#721c24'; }
        else if (status === 'syncing') { syncStatus.style.background = '#fff3cd'; syncStatus.style.color = '#856404'; }
        else { syncStatus.style.background = 'var(--hover-bg)'; syncStatus.style.color = 'var(--text-primary)'; }
    }
}
window.updateSyncStatus = updateSyncStatus;

function smartMergeData(local, cloud, cloudLastModified = 0) {
    if (!local) return cloud || {};
    if (!cloud) return local;
    const localResetAt = Number(local.dataResetAt || 0);
    const cloudResetAt = Number(cloud.dataResetAt || 0);
    if (localResetAt !== cloudResetAt) {
        return localResetAt > cloudResetAt ? local : cloud;
    }

    const merged = { ...local };
    const cloudIsNewer = cloudLastModified > (local.lastModified || 0);
    const localCycleStartedAt = Number(local.challenge?.cycleStartedAt || 0);
    const cloudCycleStartedAt = Number(cloud.challenge?.cycleStartedAt || 0);
    const cloudHasNewerChallenge = cloudCycleStartedAt > localCycleStartedAt ||
        (cloudCycleStartedAt === localCycleStartedAt && cloudIsNewer);
    const sameChallenge = (localCycleStartedAt > 0 && localCycleStartedAt === cloudCycleStartedAt) ||
        (!localCycleStartedAt && !cloudCycleStartedAt && local.challenge?.startDate === cloud.challenge?.startDate);
    const cycleData = cloudHasNewerChallenge ? cloud : local;

    function mergeMaps(key) {
        merged[key] = merged[key] || {};
        const localMap = local[key] || {};
        const cloudMap = cloud[key] || {};
        const allKeys = Array.from(new Set([...Object.keys(localMap), ...Object.keys(cloudMap)]));
        allKeys.forEach(k => {
            const lv = localMap[k];
            const cv = cloudMap[k];
            if (lv === undefined) merged[key][k] = cv;
            else if (cv === undefined) merged[key][k] = lv;
            else {
                if ((local.lastModified || 0) > (cloudLastModified || 0)) merged[key][k] = lv;
                else merged[key][k] = cv;
            }
        });
    }
    if (sameChallenge) {
        ['steps', 'studyHours', 'mood', 'completedTasks', 'reflections', 'runLog', 'workoutFocus'].forEach(k => mergeMaps(k));
        merged.activityTimes = Array.from(new Set([
            ...(Array.isArray(local.activityTimes) ? local.activityTimes : []),
            ...(Array.isArray(cloud.activityTimes) ? cloud.activityTimes : [])
        ])).sort((a, b) => a - b);

        const localMap = local.completedWorkouts || {};
        const cloudMap = cloud.completedWorkouts || {};
        const allKeys = Array.from(new Set([...Object.keys(localMap), ...Object.keys(cloudMap)]));
        merged.completedWorkouts = {};
        allKeys.forEach(k => {
            const lv = Array.isArray(localMap[k]) ? localMap[k] : [];
            const cv = Array.isArray(cloudMap[k]) ? cloudMap[k] : [];
            merged.completedWorkouts[k] = Array.from(new Set([...lv, ...cv]));
        });
    } else {
        ['steps', 'studyHours', 'mood', 'completedTasks', 'completedWorkouts', 'reflections', 'runLog', 'workoutFocus']
            .forEach(key => {
                merged[key] = cycleData[key] && typeof cycleData[key] === 'object' ? cycleData[key] : {};
            });
        merged.activityTimes = Array.isArray(cycleData.activityTimes) ? cycleData.activityTimes : [];
    }

    {
        const localHistory = Array.isArray(local.challengeHistory) ? local.challengeHistory : [];
        const cloudHistory = Array.isArray(cloud.challengeHistory) ? cloud.challengeHistory : [];
        const byId = new Map();
        [...cloudHistory, ...localHistory].forEach(entry => {
            if (entry && entry.id) byId.set(entry.id, entry);
        });
        merged.challengeHistory = Array.from(byId.values());
    }
    merged.rewards = (cloudIsNewer ? cloud.rewards : local.rewards) || [];
    merged.rewardsGoal = cloudIsNewer
        ? (cloud.rewardsGoal ?? local.rewardsGoal ?? '')
        : (local.rewardsGoal ?? cloud.rewardsGoal ?? '');
    {
        const localStudio = local.challengeStudio && typeof local.challengeStudio === 'object' ? local.challengeStudio : {};
        const cloudStudio = cloud.challengeStudio && typeof cloud.challengeStudio === 'object' ? cloud.challengeStudio : {};
        const localChallenges = Array.isArray(localStudio.challenges) ? localStudio.challenges : [];
        const cloudChallenges = Array.isArray(cloudStudio.challenges) ? cloudStudio.challenges : [];
        const challengeById = new Map();
        [...localChallenges, ...cloudChallenges].forEach(challenge => {
            if (!challenge?.id) return;
            const existing = challengeById.get(challenge.id);
            if (!existing) {
                challengeById.set(challenge.id, JSON.parse(JSON.stringify(challenge)));
                return;
            }
            const localVersion = localChallenges.find(item => item?.id === challenge.id);
            const cloudVersion = cloudChallenges.find(item => item?.id === challenge.id);
            const preferred = cloudIsNewer ? (cloudVersion || existing) : (localVersion || existing);
            const mergedChallenge = JSON.parse(JSON.stringify(preferred));
            const scheduleByDate = new Map();
            for (const day of [...(localVersion?.schedule || []), ...(cloudVersion?.schedule || [])]) {
                if (!day?.date) continue;
                const current = scheduleByDate.get(day.date);
                if (!current) {
                    scheduleByDate.set(day.date, JSON.parse(JSON.stringify(day)));
                    continue;
                }
                const exerciseByName = new Map();
                for (const exercise of [...(current.exercises || []), ...(day.exercises || [])]) {
                    if (!exercise) continue;
                    const key = exercise.name || exercise.id || JSON.stringify(exercise);
                    const existingExercise = exerciseByName.get(key);
                    exerciseByName.set(key, existingExercise
                        ? { ...existingExercise, ...exercise, completed: Boolean(existingExercise.completed || exercise.completed) }
                        : exercise);
                }
                scheduleByDate.set(day.date, {
                    ...current,
                    ...day,
                    completed: Boolean(current.completed || day.completed),
                    exercises: exerciseByName.size > 0 ? Array.from(exerciseByName.values()) : (day.exercises || current.exercises || [])
                });
            }
            if (scheduleByDate.size > 0) {
                mergedChallenge.schedule = Array.from(scheduleByDate.values()).sort((a, b) => String(a.date).localeCompare(String(b.date)));
                const workoutDays = mergedChallenge.schedule.filter(scheduleDay => !scheduleDay.rest);
                const allWorkoutsComplete = workoutDays.length > 0 && workoutDays.every(scheduleDay => scheduleDay.completed);
                if (localVersion?.status === 'completed' || cloudVersion?.status === 'completed' || allWorkoutsComplete) {
                    mergedChallenge.status = 'completed';
                    mergedChallenge.completedAt = localVersion?.completedAt || cloudVersion?.completedAt || mergedChallenge.completedAt;
                }
            }
            challengeById.set(challenge.id, mergedChallenge);
        });
        const localDraft = local.challengeStudioDraft;
        const cloudDraft = cloud.challengeStudioDraft;
        merged.challengeStudio = {
            activeChallengeId: cloudIsNewer
                ? (cloudStudio.activeChallengeId ?? localStudio.activeChallengeId ?? null)
                : (localStudio.activeChallengeId ?? cloudStudio.activeChallengeId ?? null),
            challenges: Array.from(challengeById.values()),
            xp: Math.max(Number(localStudio.xp) || 0, Number(cloudStudio.xp) || 0),
            badges: Array.from(new Set([
                ...(Array.isArray(localStudio.badges) ? localStudio.badges : []),
                ...(Array.isArray(cloudStudio.badges) ? cloudStudio.badges : [])
            ])),
            certificates: (() => {
                const byId = new Map();
                [...(cloudStudio.certificates || []), ...(localStudio.certificates || [])].forEach(certificate => {
                    if (certificate?.id) byId.set(certificate.id, certificate);
                });
                return Array.from(byId.values());
            })()
        };
        merged.challengeStudioDraft = cloudIsNewer
            ? (cloudDraft ?? localDraft ?? null)
            : (localDraft ?? cloudDraft ?? null);
    }
    merged.challenge = { ...(cloudHasNewerChallenge ? cloud.challenge : local.challenge) };
    if (sameChallenge) {
        const localDays = Array.isArray(local.challenge?.completedDays) ? local.challenge.completedDays : [];
        const cloudDays = Array.isArray(cloud.challenge?.completedDays) ? cloud.challenge.completedDays : [];
        merged.challenge.completedDays = Array.from(new Set([...localDays, ...cloudDays])).sort();
    }
    merged.tasks = cloud.tasks || local.tasks;
    if (local.weeklyTasks || cloud.weeklyTasks) {
        merged.weeklyTasks = {
            enabled: (cloudLastModified > (local.lastModified || 0)) ? (cloud.weeklyTasks?.enabled ?? local.weeklyTasks?.enabled ?? false) : (local.weeklyTasks?.enabled ?? cloud.weeklyTasks?.enabled ?? false),
            monday: [...new Set([...(local.weeklyTasks?.monday || []), ...(cloud.weeklyTasks?.monday || [])])],
            tuesday: [...new Set([...(local.weeklyTasks?.tuesday || []), ...(cloud.weeklyTasks?.tuesday || [])])],
            wednesday: [...new Set([...(local.weeklyTasks?.wednesday || []), ...(cloud.weeklyTasks?.wednesday || [])])],
            thursday: [...new Set([...(local.weeklyTasks?.thursday || []), ...(cloud.weeklyTasks?.thursday || [])])],
            friday: [...new Set([...(local.weeklyTasks?.friday || []), ...(cloud.weeklyTasks?.friday || [])])],
            saturday: [...new Set([...(local.weeklyTasks?.saturday || []), ...(cloud.weeklyTasks?.saturday || [])])],
            sunday: [...new Set([...(local.weeklyTasks?.sunday || []), ...(cloud.weeklyTasks?.sunday || [])])]
        };
    }
    if (sameChallenge && (Array.isArray(local.gallery) || Array.isArray(cloud.gallery))) {
        const allPhotos = [...(local.gallery || []), ...(cloud.gallery || [])];
        const seen = new Set();
        merged.gallery = allPhotos.filter(photo => {
            const key = typeof photo === 'string' ? photo : JSON.stringify(photo);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    } else if (sameChallenge) {
        merged.gallery = cloud.gallery || local.gallery;
    } else {
        merged.gallery = Array.isArray(cycleData.gallery) ? cycleData.gallery : [];
    }
    merged.badges = { ...(sameChallenge ? (cloudIsNewer ? cloud.badges : local.badges) : cycleData.badges) };
    if (cloudLastModified > (local.lastModified || 0)) merged.settings = { ...(local.settings || {}), ...(cloud.settings || {}) };
    else merged.settings = { ...(cloud.settings || {}), ...(local.settings || {}) };
    merged.streak = sameChallenge ? Math.max(cloud.streak || 0, local.streak || 0) : (cycleData.streak || 0);
    merged.longestStreak = sameChallenge
        ? Math.max(cloud.longestStreak || 0, local.longestStreak || 0)
        : (cycleData.longestStreak || 0);
    merged.lastModified = Math.max(local.lastModified || 0, cloud.lastModified || 0, Date.now());
    return merged;
}

function applySnapshotFromSource(source, sourceTimestamp = Date.now()) {
    if (!source || typeof source !== 'object') return false;
    if (typeof AppData === 'undefined') return false;

    const snapshot = JSON.parse(JSON.stringify(source));
    Object.keys(AppData).forEach(key => {
        if (key !== 'lastModified') delete AppData[key];
    });
    Object.assign(AppData, snapshot);
    AppData.lastModified = Number(sourceTimestamp) || Date.now();
    localStorage.setItem('kawaiiQuestData', JSON.stringify(AppData));
    if (typeof updateAllDisplays === 'function') updateAllDisplays();
    return true;
}

function setupAuthUI() {
    const loginBtn = document.getElementById('loginBtn');
    const logoutBtn = document.getElementById('logoutBtn');
    if (loginBtn) loginBtn.addEventListener('click', loginWithGoogle);
    if (logoutBtn) logoutBtn.addEventListener('click', logout);
}

function requireFirebaseAccess() {
    if (!hasFirebaseConfig || !auth || !db) {
        console.warn('⚠️ Firebase nie jest skonfigurowane — pomijam logowanie/synchronizację.');
        if (typeof showNotification === 'function') showNotification('⚠️ Synchronizacja Firebase jest wyłączona w tej wersji repozytorium. Użyj lokalnych danych.', 'warning');
        return false;
    }
    return true;
}

function formatFirebaseError(operation, error) {
    const code = error?.code || 'unknown';
    const message = error?.message || 'Nieznany błąd';
    return `${operation}: ${code} - ${message}`;
}

async function loginWithGoogle() {
    if (!requireFirebaseAccess()) return;
    console.log('🔐 loginWithGoogle called!');
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
        updateSyncStatus('syncing', 'Logowanie...', '⏳');
        if (typeof playClickSound === 'function') playClickSound();
        await signInWithPopup(auth, provider);
    } catch (error) {
        window.firebaseLastError = formatFirebaseError('LOGIN', error);
        updateSyncStatus('error', 'Błąd logowania', '❌');
        if (typeof showNotification === 'function') showNotification('❌ Błąd logowania: ' + error.message, 'error');
    }
}

async function logout({ skipPendingSave = false } = {}) {
    if (!requireFirebaseAccess()) return;
    try {
        if (typeof AppData !== 'undefined' && AppData && typeof AppData.lastModified !== 'undefined') {
            AppData.lastModified = Date.now();
            localStorage.setItem('kawaiiQuestData', JSON.stringify(AppData));
        }
        if (!skipPendingSave && typeof window.flushPendingFirestoreSave === 'function') {
            await window.flushPendingFirestoreSave();
        }
        if (typeof playClickSound === 'function') playClickSound();
        await signOut(auth);
        window.firebaseSyncPausedReason = null;
        updateSyncStatus('disconnected', 'Rozłączono', '⚠️');
        if (typeof showNotification === 'function') showNotification('👋 Wylogowano pomyślnie', 'success');
    } catch (error) {
        window.firebaseLastError = formatFirebaseError('LOGOUT', error);
        updateSyncStatus('error', 'Błąd wylogowania', '❌');
        if (typeof showNotification === 'function') showNotification('❌ Błąd wylogowania', 'error');
    }
}

function onUserLogin(user) {
    if (!user) return;
    const previousUserId = currentUser && currentUser.uid ? currentUser.uid : null;
    if (previousUserId && previousUserId === user.uid) return;

    currentUser = user;
    window.firebaseCurrentUser = user;
    const loginBtn = document.getElementById('loginBtn');
    const userInfo = document.getElementById('userInfo');
    const userName = document.getElementById('userName');
    const userPhoto = document.getElementById('userPhoto');
    if (loginBtn) loginBtn.style.display = 'none';
    if (userInfo) userInfo.style.display = 'flex';
    if (userName) userName.textContent = user.displayName || user.email;
    if (userPhoto) userPhoto.src = user.photoURL || 'https://via.placeholder.com/36';

    if (unsubscribeSnapshot) {
        unsubscribeSnapshot();
        unsubscribeSnapshot = null;
    }

    (async () => {
        try {
            updateSyncStatus('syncing', 'Synchronizacja...', '🔄');
            const loaded = await loadDataFromFirestore();
            if (!loaded) {
                window.firebaseSyncPausedReason = 'cloud-data-deleted';
                setupRealtimeSync();
                updateSyncStatus('disconnected', 'Synchronizacja wstrzymana', '⚠️');
                return;
            }
            window.firebaseSyncPausedReason = null;
            updateSyncStatus('connected', 'Połączono', '✅');
        } catch (err) {
            window.firebaseLastError = window.firebaseLastError || formatFirebaseError('SYNC', err);
            updateSyncStatus('error', 'Błąd synchronizacji', '❌');
        }
        try {
            setupRealtimeSync();
            const syncStatus = document.getElementById('syncStatus');
            if (syncStatus) syncStatus.style.display = 'none';
        } catch (e) {
            window.firebaseLastError = formatFirebaseError('REALTIME', e);
            updateSyncStatus('error', 'Błąd realtime sync', '❌');
        }
    })();
}

function onUserLogout() {
    const previousUserId = currentUser && currentUser.uid ? currentUser.uid : null;
    if (!previousUserId) return;

    currentUser = null;
    window.firebaseCurrentUser = null;
    window.firebaseRealtimeSyncActive = false;
    window.firebaseSyncPausedReason = null;
    syncInFlight = null;
    const syncStatus = document.getElementById('syncStatus');
    if (syncStatus) syncStatus.style.display = 'none';
    const loginBtn = document.getElementById('loginBtn');
    const userInfo = document.getElementById('userInfo');
    if (loginBtn) loginBtn.style.display = 'block';
    if (userInfo) userInfo.style.display = 'none';
    if (unsubscribeSnapshot) {
        unsubscribeSnapshot();
        unsubscribeSnapshot = null;
    }
}

async function loadDataFromFirestore() {
    if (!currentUser) return;
    const justDeleted = sessionStorage.getItem('deletionReload');
    const alreadyNotifiedDeletion = sessionStorage.getItem('cloudDeletionPending');
    try {
        const docRef = doc(db, 'users', currentUser.uid);
        window.firebaseLastReadAttempt = new Date().toISOString();
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
            const cloudData = docSnap.data();
            if (cloudData.deleted === true || cloudData.data === null) {
                try {
                    const prev = localStorage.getItem('kawaiiQuestData');
                    if (prev) localStorage.setItem('kawaiiQuestData_cloudDeletionBackup', prev);
                } catch (e) {}
                return false;
            }
            if (justDeleted) sessionStorage.removeItem('deletionReload');
            if (alreadyNotifiedDeletion) sessionStorage.removeItem('cloudDeletionPending');
            const localData = localStorage.getItem('kawaiiQuestData');
            const parsedLocalData = localData ? JSON.parse(localData) : {};
            const localLastModified = parsedLocalData.lastModified || 0;
            const cloudLastModified = Number(cloudData.lastModified || 0);
            const localResetAt = Number(parsedLocalData.dataResetAt || 0);
            const cloudResetAt = Number(cloudData.data?.dataResetAt || 0);

            if (cloudResetAt > localResetAt && cloudData.data) {
                applySnapshotFromSource(cloudData.data, cloudLastModified || Date.now());
                return true;
            }

            if (localLastModified && cloudLastModified && localLastModified > cloudLastModified && localResetAt >= cloudResetAt) {
                await saveDataToFirestore();
                return true;
            }

            if (typeof AppData !== 'undefined' && cloudData.data) {
                const hasData = isMeaningfulData(cloudData.data);
                if (hasData) {
                    applySnapshotFromSource(smartMergeData(AppData, cloudData.data, cloudLastModified), cloudLastModified || Date.now());
                }
            }
            return true;
        } else {
            if (justDeleted) return false;
            await saveDataToFirestore();
            return true;
        }
    } catch (error) {
        window.firebaseLastError = formatFirebaseError('READ', error);
        if (error.code === 'permission-denied' && typeof showNotification === 'function') {
            showNotification('🔒 Brak uprawnień odczytu Firestore!', 'error');
        }
        throw error;
    }
}

async function syncNow() {
    if (syncInFlight) return syncInFlight;

    syncInFlight = (async () => {
        if (!currentUser) {
            if (typeof AppData !== 'undefined') {
                AppData.lastModified = Date.now();
                localStorage.setItem('kawaiiQuestData', JSON.stringify(AppData));
            }
            return false;
        }
        if (isBrowserOffline()) {
            window.firebaseSyncPausedReason = 'offline';
            window.firebaseLastError = null;
            updateSyncStatus('syncing', 'Oczekiwanie na połączenie', '📴');
            return false;
        }
        updateSyncStatus('syncing', 'Synchronizacja...', '🔄');
        try {
            const loaded = await loadDataFromFirestore();
            if (loaded === false) {
                window.firebaseLastError = null;
                window.firebaseSyncPausedReason = 'cloud-data-deleted';
                updateSyncStatus('disconnected', 'Synchronizacja wstrzymana', '⚠️');
                return false;
            }
            await saveDataToFirestore();
            window.firebaseSyncPausedReason = null;
            window.firebaseLastError = null;
            updateSyncStatus('connected', 'Zsynchronizowano', '✅');
            return true;
        } catch (error) {
            window.firebaseLastError = window.firebaseLastError || formatFirebaseError('SYNC', error);
            updateSyncStatus('error', 'Błąd synchronizacji', '❌');
            throw error;
        }
    })();

    try {
        return await syncInFlight;
    } finally {
        syncInFlight = null;
    }
}

async function forcePull() {
    if (!currentUser) {
        if (typeof showNotification === 'function') showNotification('⚠️ Musisz być zalogowany aby pobrać dane z chmury', 'warning');
        return;
    }
    if (isBrowserOffline()) {
        window.firebaseSyncPausedReason = 'offline';
        updateSyncStatus('syncing', 'Oczekiwanie na połączenie', '📴');
        return;
    }
    updateSyncStatus('syncing', 'Pobieranie z chmury...', '⬇️');
    try {
        const docRef = doc(db, 'users', currentUser.uid);
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
            const cloud = docSnap.data();
            if (cloud.deleted === true || cloud.data === null) {
                window.firebaseSyncPausedReason = 'cloud-data-deleted';
                updateSyncStatus('disconnected', 'Synchronizacja wstrzymana', '⚠️');
                return;
            }
            if (cloud.data) {
                applySnapshotFromSource(cloud.data, cloud.lastModified || Date.now());
                window.firebaseSyncPausedReason = null;
                updateSyncStatus('connected', 'Dane pobrane!', '✅');
                if (typeof showNotification === 'function') showNotification('✅ Dane pobrane z chmury!', 'success');
            } else {
                updateSyncStatus('error', 'Brak danych w chmurze', '❌');
                if (typeof showNotification === 'function') showNotification('⚠️ Brak danych w chmurze do pobrania', 'warning');
            }
        } else {
            updateSyncStatus('error', 'Brak danych w chmurze', '❌');
            if (typeof showNotification === 'function') showNotification('⚠️ Nie znaleziono danych w chmurze', 'warning');
        }
    } catch (error) {
        window.firebaseLastError = formatFirebaseError('READ', error);
        updateSyncStatus('error', 'Błąd pobierania', '❌');
        if (typeof showNotification === 'function') showNotification('❌ Błąd pobierania: ' + error.message, 'error');
        throw error;
    }
}

async function forcePush() {
    if (!currentUser) {
        if (typeof showNotification === 'function') showNotification('⚠️ Musisz być zalogowany aby wysłać dane do chmury', 'warning');
        return;
    }
    if (isBrowserOffline()) {
        window.firebaseSyncPausedReason = 'offline';
        updateSyncStatus('syncing', 'Oczekiwanie na połączenie', '📴');
        return;
    }
    updateSyncStatus('syncing', 'Wysyłanie do chmury...', '⬆️');
    try {
        await saveDataToFirestore();
        window.firebaseSyncPausedReason = null;
        updateSyncStatus('connected', 'Dane wysłane!', '✅');
        if (typeof showNotification === 'function') showNotification('✅ Dane wysłane do chmury!', 'success');
    } catch (error) {
        window.firebaseLastError = formatFirebaseError('WRITE', error);
        updateSyncStatus('error', 'Błąd wysyłania', '❌');
        if (typeof showNotification === 'function') showNotification('❌ Błąd wysyłania: ' + error.message, 'error');
        throw error;
    }
}

window.syncNow = syncNow;
window.forcePull = forcePull;
window.forcePush = forcePush;

async function saveDataToFirestore() {
    if (!currentUser) {
        if (typeof AppData !== 'undefined') {
            AppData.lastModified = Date.now();
            localStorage.setItem('kawaiiQuestData', JSON.stringify(AppData));
        }
        return;
    }
    if (isBrowserOffline()) {
        throw new Error('Brak połączenia z Internetem');
    }
    window.firebaseLastWriteAttempt = new Date().toISOString();
    if (typeof AppData === 'undefined') return;
    const hasData = isMeaningfulData(AppData);
    if (!hasData) return;
    try {
        const serializedData = JSON.stringify(AppData);
        const dataSizeBytes = new TextEncoder().encode(serializedData).byteLength;
        if (dataSizeBytes > FIRESTORE_DATA_MAX_BYTES) {
            const error = new Error('Dane przekraczają bezpieczny limit synchronizacji Firestore.');
            error.code = 'resource-exhausted';
            throw error;
        }

        const docRef = doc(db, 'users', currentUser.uid);
        if (typeof AppData !== 'undefined') AppData.lastModified = Date.now();
        await setDoc(docRef, {
            data: AppData,
            lastModified: AppData.lastModified,
            email: currentUser.email,
            deleted: false,
            updatedAt: serverTimestamp()
        }, { merge: true });
        window.firebaseLastError = null;
        window.firebasePayloadSizeWarningShown = false;
        localStorage.setItem('kawaiiQuestData', JSON.stringify(AppData));
    } catch (error) {
        window.firebaseLastError = formatFirebaseError('WRITE', error);
        if (error.code === 'resource-exhausted') {
            updateSyncStatus('error', 'Dane są zbyt duże do synchronizacji', '❌');
            if (!window.firebasePayloadSizeWarningShown && typeof showNotification === 'function') {
                showNotification('⚠️ Dane są zbyt duże do synchronizacji z chmurą. Usuń część zdjęć lub pobierz kopię JSON. Dane lokalne pozostają dostępne.', 'warning');
                window.firebasePayloadSizeWarningShown = true;
            }
        }
        if (error.code === 'permission-denied' && typeof showNotification === 'function') {
            showNotification('🔒 Brak uprawnień zapisu Firestore!', 'error');
        }
        try {
            if (typeof AppData !== 'undefined') {
                AppData.lastModified = Date.now();
                localStorage.setItem('kawaiiQuestData', JSON.stringify(AppData));
            }
        } catch (localError) {
            console.error('❌ Nie udało się zachować lokalnej kopii po błędzie synchronizacji:', localError);
        }
        throw error;
    }
    resumeSyncAfterSuccessfulWrite();
}

function resumeSyncAfterSuccessfulWrite() {
    if (window.firebaseSyncPausedReason !== 'cloud-data-deleted') return;

    window.firebaseSyncPausedReason = null;
    try {
        setupRealtimeSync();
    } catch (error) {
        window.firebaseLastError = formatFirebaseError('REALTIME', error);
        window.firebaseRealtimeSyncActive = false;
        updateSyncStatus('error', 'Błąd realtime sync', '❌');
        return;
    }

    if (window.firebaseRealtimeSyncActive) {
        updateSyncStatus('connected', 'Zsynchronizowano', '✅');
    }
}

function setupRealtimeSync() {
    if (!currentUser || unsubscribeSnapshot) return;
    const docRef = doc(db, 'users', currentUser.uid);
    unsubscribeSnapshot = onSnapshot(docRef, (docSnap) => {
        window.firebaseRealtimeSyncActive = true;
        if (isBrowserOffline()) {
            window.firebaseSyncPausedReason = 'offline';
            updateSyncStatus('syncing', 'Oczekiwanie na połączenie', '📴');
            return;
        }
        window.firebaseLastError = null;
        if (docSnap.exists()) {
            const cloudData = docSnap.data();
            if (cloudData.deleted === true || cloudData.data === null) {
                const alreadyReloaded = sessionStorage.getItem('deletionReload');
                const alreadyNotifiedDeletion = sessionStorage.getItem('cloudDeletionPending');
                if (alreadyReloaded || alreadyNotifiedDeletion) {
                    if (unsubscribeSnapshot) { unsubscribeSnapshot(); unsubscribeSnapshot = null; }
                    window.firebaseRealtimeSyncActive = false;
                    return;
                }
                if (unsubscribeSnapshot) { unsubscribeSnapshot(); unsubscribeSnapshot = null; }
                window.firebaseRealtimeSyncActive = false;
                window.firebaseSyncPausedReason = 'cloud-data-deleted';
                try {
                    const prev = localStorage.getItem('kawaiiQuestData');
                    if (prev) localStorage.setItem('kawaiiQuestData_cloudDeletionBackup', prev);
                } catch (e) {}
                updateSyncStatus('disconnected', 'Synchronizacja wstrzymana', '⚠️');
                return;
            }
            if (sessionStorage.getItem('deletionReload')) sessionStorage.removeItem('deletionReload');
            if (sessionStorage.getItem('cloudDeletionPending')) sessionStorage.removeItem('cloudDeletionPending');
            window.firebaseSyncPausedReason = null;
            if (typeof AppData !== 'undefined') {
                const cloudLastModified = Number(cloudData.lastModified || 0);
                const localLastModified = Number(AppData.lastModified || 0);
                const cloudResetAt = Number(cloudData.data?.dataResetAt || 0);
                const localResetAt = Number(AppData.dataResetAt || 0);
                if (cloudResetAt !== localResetAt) {
                    if (cloudResetAt > localResetAt && cloudData.data) {
                        applySnapshotFromSource(cloudData.data, cloudLastModified || Date.now());
                    } else if (localResetAt > cloudResetAt && typeof window.saveDataToFirestore === 'function') {
                        window.saveDataToFirestore().catch(error => {
                            console.warn('Nie udało się zsynchronizować lokalnego resetu:', error);
                        });
                    }
                    return;
                }
                if (cloudLastModified && cloudLastModified > localLastModified && cloudData.data) {
                    const hasData = isMeaningfulData(cloudData.data);
                    if (hasData) {
                        applySnapshotFromSource(smartMergeData(AppData, cloudData.data, cloudLastModified), cloudLastModified);
                    }
                }
            }
        }
    }, (error) => {
        window.firebaseLastError = formatFirebaseError('REALTIME', error);
        window.firebaseRealtimeSyncActive = false;
        updateSyncStatus('error', 'Synchronizacja w tle przerwana', '⚠️');
    });
    window.firebaseRealtimeSyncActive = true;
}

let _saveTimer = null;
let _saveWaiters = [];
let _saveInFlight = null;

async function performScheduledSave() {
    while (_saveInFlight) {
        try {
            await _saveInFlight;
        } catch {}
    }
    const waiters = _saveWaiters;
    _saveWaiters = [];
    if (waiters.length === 0) return;
    if (isBrowserOffline()) {
        window.firebaseSyncPausedReason = 'offline';
        updateSyncStatus('syncing', 'Oczekiwanie na połączenie', '📴');
        waiters.forEach(({ resolve }) => resolve(false));
        return;
    }
    const savePromise = saveDataToFirestore();
    _saveInFlight = savePromise;
    try {
        await savePromise;
        waiters.forEach(({ resolve }) => resolve(true));
    } catch (error) {
        updateSyncStatus('error', 'Błąd zapisu do chmury', '❌');
        waiters.forEach(({ reject }) => reject(error));
    } finally {
        if (_saveInFlight === savePromise) _saveInFlight = null;
    }
}

async function flushPendingFirestoreSave() {
    if (_saveTimer) {
        clearTimeout(_saveTimer);
        _saveTimer = null;
        await performScheduledSave();
        return;
    }
    if (_saveInFlight) {
        await _saveInFlight;
    } else if (!isBrowserOffline()) {
        await saveDataToFirestore();
    }
}

function scheduleSaveToFirestore(delay = 800) {
    if (_saveTimer) {
        clearTimeout(_saveTimer);
        _saveTimer = null;
    }
    return new Promise((resolve, reject) => {
        _saveWaiters.push({ resolve, reject });
        _saveTimer = setTimeout(async () => {
            _saveTimer = null;
            try {
                await performScheduledSave();
            } catch {}
        }, delay);
    });
}
window.saveDataToFirestore = scheduleSaveToFirestore;
window.flushPendingFirestoreSave = flushPendingFirestoreSave;

async function deleteDataFromFirestore() {
    if (!currentUser) return;
    try {
        await flushPendingFirestoreSave();
        const docRef = doc(db, 'users', currentUser.uid);
        await setDoc(docRef, { data: null, lastModified: Date.now(), email: currentUser.email, deleted: true, updatedAt: serverTimestamp() });
        if (typeof showNotification === 'function') showNotification('🗑️ Dane usunięte z chmury', 'success');
    } catch (error) {
        if (error.code === 'permission-denied' && typeof showNotification === 'function') showNotification('⚠️ Brak uprawnień do usunięcia.', 'warning');
        throw error;
    }
}
window.deleteDataFromFirestore = deleteDataFromFirestore;

async function initFirebaseSync() {
    if (!hasFirebaseConfig || !auth || !db) return;

    setupAuthUI();
    onAuthStateChanged(auth, (user) => {
        const previousUserId = currentUser && currentUser.uid ? currentUser.uid : null;

        if (!authStateInitialized && !user && !previousUserId) {
            authStateInitialized = true;
            return;
        }

        if (user && user.uid !== previousUserId) {
            authStateInitialized = true;
            onUserLogin(user);
            return;
        }

        if (!user && previousUserId) {
            authStateInitialized = true;
            onUserLogout();
            return;
        }

        authStateInitialized = true;
    });

    let visibilitySyncTimer = null;
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && typeof window.syncNow === 'function' && !isBrowserOffline()) {
            if (visibilitySyncTimer) clearTimeout(visibilitySyncTimer);
            visibilitySyncTimer = setTimeout(() => {
                window.syncNow().catch(error => {
                    console.warn('Nie udało się zsynchronizować po powrocie do aplikacji:', error);
                });
            }, 300);
        }
    });

    window.addEventListener('online', () => {
        window.firebaseSyncPausedReason = null;
        if (typeof window.syncNow === 'function') {
            setTimeout(() => {
                window.syncNow().catch(error => {
                    console.warn('Nie udało się zsynchronizować po odzyskaniu połączenia:', error);
                });
            }, 300);
        }
    });

    window.addEventListener('offline', () => {
        window.firebaseSyncPausedReason = 'offline';
        updateSyncStatus('syncing', 'Oczekiwanie na połączenie', '📴');
    });

    window.addEventListener('beforeunload', async () => {
        if (isBrowserOffline()) return;
        try {
            if (typeof window.flushPendingFirestoreSave === 'function') {
                await window.flushPendingFirestoreSave();
            }
        } catch (err) {
            console.warn('⚠️ Nie udało się zapisać danych przed zamknięciem:', err);
        }
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initFirebaseSync);
} else {
    initFirebaseSync();
}

window.loginWithGoogle = loginWithGoogle;
window.logoutUser = logout;
window.auth = auth;
window.db = db;

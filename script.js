
/* =========================================================
   PIXEL PICK — CUSTOMER WEBSITE
   Accounts, personal details, navigation, competitions,
   ten-task visual game, Sandbox PayFast checkout,
   account history, referrals and customer support.
   ========================================================= */

const SUPABASE_URL = 'https://cxhclxtbtrsyfigqleeg.supabase.co';

const SUPABASE_PUBLISHABLE_KEY =
  'sb_publishable_N4pRAlpCzjTEoKR7TCYOEA_Irj7mCrv';

const SITE_URL = 'https://pixelpickcustomer.co.za';
const TURNSTILE_SITE_KEY = '0x4AAAAAAF-RWWgVowvnilq4';

let turnstileWidgetId = null;
let turnstileToken = '';
let turnstileScriptPromise = null;
const VERIFY_CHALLENGE_URL =
  `${SUPABASE_URL}/functions/v1/verify-skill-challenge`;

const CREATE_PAYMENT_ORDER_URL =
  `${SUPABASE_URL}/functions/v1/create-payment-order`;

const CREATE_BANK_TRANSFER_ORDER_URL =
  `${SUPABASE_URL}/functions/v1/create-bank-transfer-order`;

const CHECK_BANK_TRANSFER_STATUS_URL =
  `${SUPABASE_URL}/functions/v1/check-bank-transfer-status`;

const ACCOUNT_HISTORY_URL =
  `${SUPABASE_URL}/functions/v1/my-account-history`;

const START_COMPETITION_ATTEMPT_URL =
  `${SUPABASE_URL}/functions/v1/start-competition-attempt`;

const SUBMIT_COMPETITION_ANSWER_URL =
  `${SUPABASE_URL}/functions/v1/submit-competition-answer`;

const PENDING_REFERRAL_STORAGE_KEY = 'pixelPickPendingReferralCode';
const IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const ACTIVITY_STORAGE_KEY = 'pixelPickLastActivity';
const CHECKOUT_STORAGE_KEY = 'pixelPickCheckoutInProgress';

const GAME_PAYMENT_WINDOW_MS = 30 * 60 * 1000;

const supabaseClient = window.supabase.createClient(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY
);

const modal = document.getElementById('modal');
const accountModal = document.getElementById('accountModal');

let accountMode = 'signin';
let passwordRecoveryMode = false;
let historyRequestNumber = 0;
let referralRequestNumber = 0;

let activeGameAttempt = null;
let activeGameTasks = [];
let activeGameCompletedTaskIds = [];
let activeGameEntryId = null;
let activeGameCompetitionId = null;
let activeGameNeedsPayment = false;

let activeGameMode = 'entry';
let activeReferralRewardId = null;
let activeReferralRewardRedeemed = false;

let gameSubmitting = false;
let gamePaymentBusy = false;
let gameCountdownInterval = null;
let bankTransferStatusInterval = null;

let idleLogoutTimer = null;
let lastActivityAt = 0;
let lastActivitySavedAt = 0;
let idleLogoutInProgress = false;
let idleLogoutSessionActive = false;
let accountPauseHandling = false;

let allCompetitions = [];
let selectedCompetitionId = null;
let selectedCompetitionName = 'Competition';
let activeChallengeId = null;
let challengeBusy = false;

/* =========================================================
   GENERAL HELPERS
   ========================================================= */

function element(id) {
  return document.getElementById(id);
}

function setText(id, value) {
  const node = element(id);
  if (node) node.textContent = value;
}

function setHidden(id, hidden) {
  const node = element(id);
  if (node) node.classList.toggle('hidden', hidden);
}

function makeParagraph(message) {
  const p = document.createElement('p');
  p.textContent = message;
  return p;
}

function formatDate(value) {
  if (!value) return 'Date unavailable';

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return 'Date unavailable';
  }

  return date.toLocaleString('en-ZA', {
    dateStyle: 'medium',
    timeStyle: 'short'
  });
}

function formatRand(cents) {
  const amount = Number(cents);

  if (!Number.isFinite(amount)) {
    return 'Price unavailable';
  }

  return new Intl.NumberFormat('en-ZA', {
    style: 'currency',
    currency: 'ZAR'
  }).format(amount / 100);
}

function showAccountMessage(message) {
  setText('accountMessage', message);
}

function setChallengeMessage(message) {
  setText('challengeMessage', message);
  setText('competitionMessage', message);
}

async function getAccessToken() {
  const { data, error } =
    await supabaseClient.auth.getSession();

  if (error) throw error;

  const token = data.session?.access_token;

  if (!token) {
    throw new Error('Please sign in before continuing.');
  }

  return token;
}

async function callEdgeFunction(url, body) {
  const token = await getAccessToken();

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      apikey: SUPABASE_PUBLISHABLE_KEY
    },
    body: JSON.stringify(body)
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      typeof result.error === 'string'
        ? result.error
        : `The server request failed (${response.status}).`
    );
  }

  return result;
}

/* =========================================================
   CLOUDFLARE TURNSTILE CAPTCHA
   Used for registration, sign-in and password-reset requests.
   ========================================================= */

function loadTurnstileApi() {
  if (window.turnstile) {
    return Promise.resolve();
  }

  if (turnstileScriptPromise) {
    return turnstileScriptPromise;
  }

  turnstileScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');

    script.src =
      'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

    script.async = true;
    script.defer = true;

    script.onload = () => {
      if (window.turnstile) {
        resolve();
      } else {
        turnstileScriptPromise = null;
        reject(new Error('Cloudflare security verification could not load.'));
      }
    };

    script.onerror = () => {
      turnstileScriptPromise = null;
      reject(new Error('Could not load the security verification. Please refresh the page.'));
    };

    document.head.appendChild(script);
  });

  return turnstileScriptPromise;
}

async function ensureTurnstileWidget() {
  const form = element('accountForm');

  if (!form) {
    throw new Error('The account form could not be found.');
  }

  let container = element('turnstileContainer');

  if (!container) {
    container = document.createElement('div');
    container.id = 'turnstileContainer';

    const widget = document.createElement('div');
    widget.id = 'turnstileWidget';

    const message = document.createElement('p');
    message.id = 'turnstileMessage';
    message.setAttribute('aria-live', 'polite');

    container.append(widget, message);

    const submit = form.querySelector('button[type="submit"]');

    if (submit) {
      form.insertBefore(container, submit);
    } else {
      form.appendChild(container);
    }
  }

  if (turnstileWidgetId !== null && window.turnstile) {
    return;
  }

  await loadTurnstileApi();

  turnstileWidgetId = window.turnstile.render(
    '#turnstileWidget',
    {
      sitekey: TURNSTILE_SITE_KEY,

      callback: (token) => {
        turnstileToken = token;
        setText('turnstileMessage', 'Security verification completed.');
      },

      'expired-callback': () => {
        turnstileToken = '';
        setText(
          'turnstileMessage',
          'Verification expired. Please complete the security check again.'
        );
      },

      'error-callback': () => {
        turnstileToken = '';
        setText(
          'turnstileMessage',
          'Security verification failed. Please try again.'
        );
      }
    }
  );
}

async function getTurnstileToken() {
  await ensureTurnstileWidget();

  const token =
    turnstileToken ||
    window.turnstile.getResponse(turnstileWidgetId);

  if (!token) {
    throw new Error(
      'Please complete the Cloudflare security check before continuing.'
    );
  }

  return token;
}

function resetTurnstileWidget() {
  turnstileToken = '';

  if (
    turnstileWidgetId !== null &&
    window.turnstile
  ) {
    window.turnstile.reset(turnstileWidgetId);
  }

  setText('turnstileMessage', '');
}

/* =========================================================
   CAPTURE REFERRAL CODE
   ========================================================= */

function captureReferralCodeFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const referralCode = params.get('ref');

    if (!referralCode) return;

    const cleanCode = referralCode.trim().toUpperCase();

    if (!/^PP-[A-Z0-9]{12}$/.test(cleanCode)) {
      console.warn('Invalid referral code in URL.');
      return;
    }

    sessionStorage.setItem(
      PENDING_REFERRAL_STORAGE_KEY,
      cleanCode
    );

  } catch (error) {
    console.error('Unable to capture referral code:', error);
  }
}

captureReferralCodeFromUrl();


/* =========================================================
   AUTOMATIC LOGOUT AFTER 15 MINUTES
   ========================================================= */

function getPayFastCheckoutExpiryTime() {
  const startedAt = Number(
    localStorage.getItem(CHECKOUT_STORAGE_KEY)
  );

  if (
    !Number.isFinite(startedAt) ||
    startedAt <= 0
  ) {
    localStorage.removeItem(CHECKOUT_STORAGE_KEY);
    return null;
  }

  const expiryTime = startedAt + GAME_PAYMENT_WINDOW_MS;

  if (Date.now() >= expiryTime) {
    localStorage.removeItem(CHECKOUT_STORAGE_KEY);
    return null;
  }

  return expiryTime;
}

function isPayFastCheckoutInProgress() {
  return getPayFastCheckoutExpiryTime() !== null;
}

function getLastActivityTime() {
  const stored = Number(
    localStorage.getItem(ACTIVITY_STORAGE_KEY)
  );

  return Number.isFinite(stored) && stored > 0
    ? stored
    : Date.now();
}

function saveActivityTime(force = false) {
  const now = Date.now();

  lastActivityAt = now;

  if (force || now - lastActivitySavedAt >= 5000) {
    localStorage.setItem(
      ACTIVITY_STORAGE_KEY,
      String(now)
    );

    lastActivitySavedAt = now;
  }

  scheduleIdleLogout();
}

function stopIdleLogout() {
  idleLogoutSessionActive = false;

  if (idleLogoutTimer) {
    clearTimeout(idleLogoutTimer);
    idleLogoutTimer = null;
  }

  idleLogoutInProgress = false;
  lastActivityAt = 0;
  lastActivitySavedAt = 0;
}

function scheduleIdleLogout() {
  if (idleLogoutTimer) {
    clearTimeout(idleLogoutTimer);
    idleLogoutTimer = null;
  }

  if (!idleLogoutSessionActive) return;
  if (idleLogoutInProgress) return;

  const now = Date.now();

  const elapsed = now - lastActivityAt;
  const idleRemaining = IDLE_TIMEOUT_MS - elapsed;

  const checkoutExpiry = getPayFastCheckoutExpiryTime();

    let delay = Math.max(idleRemaining, 0);

  // Keep the session protected until PayFast checkout expires.
  if (checkoutExpiry !== null) {
    delay = Math.max(checkoutExpiry - now, 0);
  }

  idleLogoutTimer = setTimeout(
    checkIdleLogout,
    Math.max(delay, 0)
  );
}

async function checkIdleLogout() {
  idleLogoutTimer = null;

  if (!idleLogoutSessionActive) return;
  if (idleLogoutInProgress) return;

  // Keep checking while PayFast checkout protection is active.
  if (isPayFastCheckoutInProgress()) {
    scheduleIdleLogout();
    return;
  }

  lastActivityAt = Math.max(
    lastActivityAt,
    getLastActivityTime()
  );

  if (Date.now() - lastActivityAt < IDLE_TIMEOUT_MS) {
    scheduleIdleLogout();
    return;
  }

  idleLogoutInProgress = true;

  try {
    await signOutAccount('inactivity');
  } finally {
    idleLogoutInProgress = false;
  }
}

function startIdleLogout(event) {
  idleLogoutSessionActive = true;

  // A fresh sign-in starts a new inactivity period.
  if (event === 'SIGNED_IN') {
    saveActivityTime(true);
    return;
  }

  // Restore the previous activity time when an existing
  // session is recovered after reopening the website.
  const storedActivity =
    localStorage.getItem(ACTIVITY_STORAGE_KEY);

  if (!storedActivity) {
    saveActivityTime(true);
    return;
  }

  lastActivityAt = getLastActivityTime();

  // Immediately check whether the customer has already
  // exceeded the 15-minute inactivity limit.
  void checkIdleLogout();
}

function wakeIdleLogout() {
  if (!idleLogoutSessionActive || idleLogoutInProgress) return;

  if (idleLogoutTimer) {
    clearTimeout(idleLogoutTimer);
    idleLogoutTimer = null;
  }

  // Recheck immediately when the customer returns to the tab.
  void checkIdleLogout();
}

function setupInactivityLogout() {
  [
    'pointerdown',
    'pointermove',
    'keydown',
    'scroll',
    'touchstart',
    'click'
  ].forEach((eventName) => {
    document.addEventListener(
      eventName,
      () => {
  if (!idleLogoutSessionActive) return;
  if (idleLogoutInProgress) return;
  if (isPayFastCheckoutInProgress()) return;

  saveActivityTime();
},
      { passive: true }
    );
  });

  // Keep multiple open tabs synchronised.
  window.addEventListener('storage', (event) => {
    if (event.key === CHECKOUT_STORAGE_KEY) {
      scheduleIdleLogout();
      return;
    }

    if (
      event.key !== ACTIVITY_STORAGE_KEY ||
      !event.newValue
    ) {
      return;
    }

    const timestamp = Number(event.newValue);

    if (Number.isFinite(timestamp)) {
      lastActivityAt = timestamp;
      scheduleIdleLogout();
    }
  });

  // Recheck inactivity when returning to a background tab.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      wakeIdleLogout();
    }
  });

  window.addEventListener('pageshow', wakeIdleLogout);
  window.addEventListener('focus', wakeIdleLogout);
}

/* =========================================================
   NAVIGATION MENU
   ========================================================= */

function closeNavigationMenu() {
  const toggle = element('menuToggle');
  const panel = element('menuPanel');

  if (!toggle || !panel) return;

  panel.classList.add('hidden');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-label', 'Open navigation menu');
}

function setupMenu() {
  const toggle = element('menuToggle');
  const panel = element('menuPanel');

  if (!toggle || !panel) return;

  toggle.addEventListener('click', (event) => {
    event.stopPropagation();

    const open = panel.classList.contains('hidden');

    panel.classList.toggle('hidden', !open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute(
      'aria-label',
      open ? 'Close navigation menu' : 'Open navigation menu'
    );
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeNavigationMenu();
    }
  });

  document.addEventListener('click', (event) => {
    if (
      !panel.contains(event.target) &&
      !toggle.contains(event.target)
    ) {
      closeNavigationMenu();
    }
  });
}


/* =========================================================
   COMPETITIONS
   Home: maximum 3 manually featured open competitions.
   Competitions page: every open competition.
   ========================================================= */


function createCompetitionCard(competition) {
  const card = document.createElement('article');
  card.className = 'competition-card';

  // Competition image
  const visual = document.createElement('div');
  visual.className = 'competition-card-image';

  if (competition.product_image_url) {
    const image = document.createElement('img');

    image.src = competition.product_image_url;
    image.alt = `Image of ${competition.name}`;
    image.loading = 'lazy';

    image.addEventListener('error', () => {
      visual.replaceChildren();
      visual.textContent = '🎁';
      visual.setAttribute('aria-hidden', 'true');
    });

    visual.appendChild(image);
  } else {
    visual.textContent = '🎁';
    visual.setAttribute('aria-hidden', 'true');
  }

  // Competition information
  const content = document.createElement('div');
  content.className = 'competition-card-content';

  const pill = document.createElement('span');
  pill.className = 'competition-card-status';
  pill.textContent = 'OPEN';

  const title = document.createElement('h3');
  title.className = 'competition-card-title';
  title.textContent = competition.name;

  const description = document.createElement('p');
  description.className = 'competition-card-description';
  description.textContent =
    competition.prize_description ||
    'See the competition rules for details.';

  // Entry price and button
  const footer = document.createElement('div');
  footer.className = 'competition-card-footer';

  const price = document.createElement('div');
  price.className = 'competition-card-price';

  const priceAmount = document.createElement('strong');
  priceAmount.textContent = formatRand(
    competition.entry_price_cents
  );

  const priceLabel = document.createElement('span');
  priceLabel.textContent = 'per entry';

  price.append(priceAmount, priceLabel);

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'competition-card-button';
  button.textContent = 'Enter Competition';

  button.addEventListener('click', () => {
    startCompetitionGame(
      String(competition.id),
      competition.name || 'Competition',
      'competition'
    );
  });

  footer.append(price, button);
  content.append(pill, title, description, footer);
  card.append(visual, content);

  return card;
}
/* =========================================================
   COMPETITION SEARCH, PRICE FILTERS AND SORTING
   ========================================================= */

function filterCompetitions() {
  const searchTerm = (
    element('competitionSearch')?.value || ''
  ).trim().toLowerCase();

  const minValue = element('competitionMinPrice')?.value;
  const maxValue = element('competitionMaxPrice')?.value;
  const sortOrder = element('competitionSort')?.value || 'newest';

  const minPrice = minValue === '' || minValue === undefined
    ? null : Number(minValue);

  const maxPrice = maxValue === '' || maxValue === undefined
    ? null : Number(maxValue);

  const grid = element('competitionGrid');

  if (!grid) return;

  let filtered = allCompetitions.filter(competition => {
    const name = (competition.name || '').toLowerCase();
    const price = Number(competition.entry_price_cents || 0) / 100;

    return (
      name.includes(searchTerm) &&
      (minPrice === null || price >= minPrice) &&
      (maxPrice === null || price <= maxPrice)
    );
  });

  if (sortOrder === 'price-low') {
    filtered.sort((a, b) =>
      Number(a.entry_price_cents) - Number(b.entry_price_cents)
    );
  } else if (sortOrder === 'price-high') {
    filtered.sort((a, b) =>
      Number(b.entry_price_cents) - Number(a.entry_price_cents)
    );
  } else if (sortOrder === 'name') {
    filtered.sort((a, b) =>
      (a.name || '').localeCompare(b.name || '')
    );
  } else {
    filtered.sort((a, b) =>
      new Date(b.created_at) - new Date(a.created_at)
    );
  }

  grid.replaceChildren();

  if (filtered.length === 0) {
    grid.appendChild(
      makeParagraph('No competitions match your filters.')
    );
    return;
  }

  filtered.forEach(competition => {
    grid.appendChild(createCompetitionCard(competition));
  });
}
/* =========================================================
   COMPETITION FILTER EVENT LISTENERS
   ========================================================= */

function setupCompetitionFilterListeners() {
  const search = element('competitionSearch');
  const minPrice = element('competitionMinPrice');
  const maxPrice = element('competitionMaxPrice');
  const sort = element('competitionSort');
  const clearButton = element('clearCompetitionFilters');

  [search, minPrice, maxPrice].forEach(input => {
    if (input && input.dataset.filterBound !== 'true') {
      input.addEventListener('input', filterCompetitions);
      input.dataset.filterBound = 'true';
    }
  });

  if (sort && sort.dataset.filterBound !== 'true') {
    sort.addEventListener('change', filterCompetitions);
    sort.dataset.filterBound = 'true';
  }

  if (clearButton && clearButton.dataset.filterBound !== 'true') {
    clearButton.addEventListener('click', () => {
      if (search) search.value = '';
      if (minPrice) minPrice.value = '';
      if (maxPrice) maxPrice.value = '';
      if (sort) sort.value = 'newest';

      filterCompetitions();
    });

    clearButton.dataset.filterBound = 'true';
  }
}

/* =========================================================
   LOAD PUBLISHED WINNERS
   ========================================================= */

async function loadPublicWinners() {
  const winnersContent = document.getElementById('winnersContent');

  if (!winnersContent) return;

  winnersContent.textContent = 'Loading winners...';

  try {
    const { data, error } = await supabaseClient.rpc(
      'get_public_winners'
    );

    if (error) {
      throw error;
    }

    winnersContent.replaceChildren();

    if (!data || data.length === 0) {
      const emptyState = document.createElement('div');
      emptyState.className = 'winners-empty-state';

      const icon = document.createElement('div');
      icon.className = 'winners-empty-icon';
      icon.textContent = '🏆';

      const heading = document.createElement('h3');
      heading.textContent = 'Winners announced on the 15th of every month!';

      const message = document.createElement('p');
      message.textContent =
        'Our monthly winners will be announced here. Check back on the 15th to see who has won and which exciting prizes they have taken home.';

      emptyState.append(icon, heading, message);
      winnersContent.appendChild(emptyState);
      return;
    }

    data.forEach((winner) => {
     const card = document.createElement('article');
card.className = 'winner-card';

// Display the month and year the winner was published.
if (winner.published_at) {
  const publishedDate = new Date(winner.published_at);

  if (!Number.isNaN(publishedDate.getTime())) {
    const monthLabel = document.createElement('div');
    monthLabel.className = 'winner-month';
    monthLabel.textContent = publishedDate.toLocaleDateString(
      'en-ZA',
      {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC'
      }
    ).toUpperCase();

    card.appendChild(monthLabel);
  }
}

const heading = document.createElement('h3');
      heading.textContent = [
        winner.first_name,
        winner.last_name
      ].filter(Boolean).join(' ');

      card.appendChild(heading);

      const imageUrl =
        winner.winner_image_url || winner.product_image_url;

      if (imageUrl) {
        const image = document.createElement('img');
        image.src = imageUrl;
        image.alt = `Photo of winner ${heading.textContent}`;
        image.loading = 'lazy';
        card.appendChild(image);
      }

      const competition = document.createElement('h4');
      competition.textContent = winner.competition_name || '';
      card.appendChild(competition);

      const prize = document.createElement('p');
      prize.textContent = winner.prize_description || '';
      card.appendChild(prize);

      if (winner.announcement_message) {
        const announcement = document.createElement('p');
        announcement.className = 'winner-announcement';
        announcement.textContent = winner.announcement_message;
        card.appendChild(announcement);
      }

      winnersContent.appendChild(card);
    });

  } catch (error) {
    console.error('Could not load public winners:', error);

    winnersContent.textContent =
      'We could not load the winners at this time. Please try again later.';
  }
}

async function loadCompetitions() {
  const grid = element('competitionGrid');
  const featuredGrid = element('featuredCompetitionGrid');
  const message = element('competitionMessage');

  if (grid) {
    grid.replaceChildren(
      makeParagraph('Loading competitions…')
    );
  }

  if (featuredGrid) {
    featuredGrid.replaceChildren(
      makeParagraph('Loading featured competitions…')
    );
  }

  if (message) {
    message.textContent = '';
  }

  try {
    const { data, error } = await supabaseClient
      .from('competitions')
      .select(
        'id, name, prize_description, entry_price_cents, closes_at, product_image_url, is_featured, created_at'
      )
      .eq('status', 'open')
      .order('created_at', { ascending: false });

    if (error) throw error;

    allCompetitions = data || [];

    // Every open competition appears on the Competitions page.
    if (grid) {
      grid.replaceChildren();

      if (!allCompetitions.length) {
        grid.appendChild(
          makeParagraph(
            'There are no open competitions at the moment. Please check back soon.'
          )
        );
      } else {
        allCompetitions.forEach((competition) => {
          grid.appendChild(
            createCompetitionCard(competition)
          );
        });
      }
    }

    // Only manually featured open competitions appear on Home.
    // The maximum number displayed is three.
    if (featuredGrid) {
      featuredGrid.replaceChildren();

      const featuredCompetitions = allCompetitions
        .filter(competition => competition.is_featured === true)
        .slice(0, 3);

      if (!featuredCompetitions.length) {
        featuredGrid.appendChild(
          makeParagraph(
            'Featured competitions will appear here soon. Please visit our Competitions page to see all available competitions.'
          )
        );
      } else {
        featuredCompetitions.forEach((competition) => {
          featuredGrid.appendChild(
            createCompetitionCard(competition)
          );
        });
      }
    }

    // Keep the referral competition dropdown populated
    // with every open competition, not only featured ones.
    populateReferralCompetitionSelect(allCompetitions);
     setupCompetitionFilterListeners();
     filterCompetitions();

  } catch (error) {
    console.error('Could not load competitions:', error);

    if (grid) {
      grid.replaceChildren(
        makeParagraph(
          'We could not load competitions. Please refresh the page and try again.'
        )
      );
    }

    if (featuredGrid) {
      featuredGrid.replaceChildren(
        makeParagraph(
          'Featured competitions could not be loaded. Please refresh the page and try again.'
        )
      );
    }

    if (message) {
      message.textContent =
        'We could not load competitions. Please refresh the page and try again.';
    }
  }
}

/* =========================================================
   ACCOUNT MODAL AND PASSWORD RESET
   ========================================================= */

async function openAccount() {
  try {
    const { data, error } =
      await supabaseClient.auth.getSession();

    if (error) throw error;

    if (data.session) {
      closeAccount();
      closeNavigationMenu();

      const accountSection = element('accountArea');
      const personalDetailsPanel = element('personalDetailsPanel');

      if (!accountSection || !personalDetailsPanel) return;

      accountSection.classList.remove('page-hidden');

      // Refresh account information before changing visibility.
      await refreshAccount();

      // Toggle Account Settings open or closed.
      personalDetailsPanel.classList.toggle('hidden');

      window.location.hash = 'accountArea';

      accountSection.scrollIntoView({
        behavior: 'smooth',
        block: 'start'
      });

      return;
    }

    // Signed-out customers still get the normal login modal.
    accountModal?.classList.remove('hidden');

    await refreshAccount();

    ensureTurnstileWidget().catch((error) => {
      console.error('Turnstile could not be displayed:', error);

      showAccountMessage(
        error.message ||
        'Security verification could not load. Please refresh the page.'
      );
    });

  } catch (error) {
    console.error('Could not open account:', error);

    showAccountMessage(
      error.message ||
      'Could not check your account. Please try again.'
    );
  }
}

async function toggleAccountSettings() {
  try {
    const { data, error } =
      await supabaseClient.auth.getSession();

    if (error) throw error;

    // If signed out, open the normal sign-in modal.
    if (!data.session) {
      await openAccount();
      return;
    }

    closeAccount();
    closeNavigationMenu();

    const accountSection = element('accountArea');
    const panel = element('personalDetailsPanel');

    if (!accountSection || !panel) return;

    // Show the My Account section.
    accountSection.classList.remove('page-hidden');

    // Open or close Account Settings immediately.
    panel.classList.toggle('hidden');

    window.location.hash = 'accountArea';

    accountSection.scrollIntoView({
      behavior: 'smooth',
      block: 'start'
    });

    // Refresh account information in the background.
    refreshAccount();

  } catch (error) {
    console.error('Could not open Account Settings:', error);

    showAccountMessage(
      error.message ||
      'Could not open Account Settings. Please try again.'
    );
  }
}

function closeAccount() {
  accountModal?.classList.add('hidden');
}

function finishSuccessfulAuthentication() {
  closeAccount();
  closeNavigationMenu();

  const homeLink = document.querySelector('a[href="#home"]');

  if (homeLink) {
    homeLink.click();
  } else {
    window.location.hash = 'home';
    window.scrollTo({
      top: 0,
      behavior: 'smooth'
    });
  }
}


function setupForgotPassword() {
  const passwordInput = element('accountPassword');

  if (
    !element('accountForm') ||
    !passwordInput ||
    element('forgotPasswordButton')
  ) {
    return;
  }

  const button = document.createElement('button');

  button.id = 'forgotPasswordButton';
  button.type = 'button';
  button.textContent = 'Forgot password?';
  button.className = 'forgot-password-button';

  passwordInput.insertAdjacentElement('afterend', button);

  button.addEventListener('click', async () => {
    const email = element('accountEmail')?.value.trim();

    if (!email) {
      showAccountMessage(
        'Enter your email address first, then select Forgot password?'
      );

      element('accountEmail')?.focus();
      return;
    }

    let captchaToken;

    try {
      captchaToken = await getTurnstileToken();
    } catch (error) {
      showAccountMessage(error.message);
      return;
    }

    button.disabled = true;
    showAccountMessage('Sending password-reset email…');

    try {
      const { error } =
        await supabaseClient.auth.resetPasswordForEmail(
          email,
          {
            redirectTo: `${SITE_URL}/?reset-password=true`,
            captchaToken
          }
        );

      if (error) throw error;

      showAccountMessage(
        'If an account exists for that email, a password-reset email will be sent. Check your inbox and spam folder.'
      );

    } catch (error) {
      console.error('Password reset request failed:', error);

      showAccountMessage(
        error.message ||
        'Could not request a password reset. Please try again.'
      );

    } finally {
      button.disabled = false;
      resetTurnstileWidget();
    }
  });
}


function showPasswordRecoveryScreen() {
  passwordRecoveryMode = true;

  const modal = element('accountModal');

  if (modal) {
    modal.classList.remove('hidden');
  }

  setText('accountTitle', 'Reset your password');

  setHidden('accountForm', true);
  setHidden('accountModeButton', true);
  setHidden('signOutButton', true);
  setHidden('passwordResetForm', false);

  setText('passwordResetMessage', '');
  setText('accountMessage', '');

  const newPassword = element('newPassword');

  if (newPassword) {
    newPassword.value = '';
    newPassword.focus();
  }
}


function setupPasswordRecovery() {
  const form = element('passwordResetForm');

  if (!form || form.dataset.recoverySetup === 'true') {
    return;
  }

  form.dataset.recoverySetup = 'true';

  form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const newPassword =
      element('newPassword')?.value || '';

    const confirmNewPassword =
      element('confirmNewPassword')?.value || '';

    const button =
      element('saveNewPasswordButton');

    if (newPassword.length < 8) {
      setText(
        'passwordResetMessage',
        'Your new password must contain at least 8 characters.'
      );
      return;
    }

    if (newPassword !== confirmNewPassword) {
      setText(
        'passwordResetMessage',
        'Your passwords do not match. Please check and try again.'
      );
      return;
    }

    if (button) {
      button.disabled = true;
    }

    setText(
      'passwordResetMessage',
      'Saving your new password…'
    );

    try {
      const { error } =
        await supabaseClient.auth.updateUser({
          password: newPassword
        });

      if (error) throw error;

      passwordRecoveryMode = false;

      // Remove the password-reset URL from the browser.
      window.history.replaceState(
        {},
        document.title,
        window.location.pathname
      );

      setHidden('passwordResetForm', true);
      setHidden('accountForm', false);
      setHidden('accountModeButton', false);

      setText('accountTitle', 'Sign in');

      if (element('accountPassword')) {
        element('accountPassword').value = '';
      }

      if (element('newPassword')) {
        element('newPassword').value = '';
      }

      if (element('confirmNewPassword')) {
        element('confirmNewPassword').value = '';
      }

      setText(
        'accountMessage',
        'Your password has been updated successfully. Please sign in with your new password.'
      );

      setText('passwordResetMessage', '');

      // Return the customer to the signed-out sign-in screen.
      const { error: signOutError } =
        await supabaseClient.auth.signOut();

      if (signOutError) {
        console.warn(
          'Password updated, but sign-out failed:',
          signOutError
        );
      }

    } catch (error) {
      console.error(
        'Password update failed:',
        error
      );

      setText(
        'passwordResetMessage',
        error.message ||
        'Could not update your password. Please try again.'
      );

    } finally {
      if (button) {
        button.disabled = false;
      }
    }
  });
}

function updateRegistrationFields(signedIn = false) {
  const registering =
    accountMode === 'signup' && !signedIn;

  setHidden('registrationFields', !registering);
  setHidden('confirmPasswordField', !registering);

  const firstName = element('accountFirstName');
  const lastName = element('accountLastName');
  const confirmPassword = element('accountConfirmPassword');
  const phone = element('accountPhone');

  if (firstName) {
    firstName.required = registering;
    firstName.disabled = signedIn;
  }

  if (lastName) {
    lastName.required = registering;
    lastName.disabled = signedIn;
  }

  if (confirmPassword) {
    confirmPassword.required = registering;
    confirmPassword.disabled = signedIn;
  }

  if (phone) {
    phone.required = false;
    phone.disabled = signedIn;
  }
}

function toggleAccountMode() {
  accountMode =
    accountMode === 'signin' ? 'signup' : 'signin';

  setText(
    'accountTitle',
    accountMode === 'signup'
      ? 'Create your account'
      : 'Sign in'
  );

  const submit = document.querySelector(
    '#accountForm button[type="submit"]'
  );

  if (submit) {
    submit.textContent =
      accountMode === 'signup' ? 'Register' : 'Sign in';
  }

  setText(
    'accountModeButton',
    accountMode === 'signup'
      ? 'Already have an account? Sign in'
      : 'Need an account? Register'
  );

  const password = element('accountPassword');

  if (password) {
    password.autocomplete =
      accountMode === 'signup'
        ? 'new-password'
        : 'current-password';
  }

  updateRegistrationFields(false);
  setHidden(
    'forgotPasswordButton',
    accountMode !== 'signin'
  );

  showAccountMessage('');
}

/* =========================================================
   PERSONAL DETAILS
   ========================================================= */


function renderPersonalDetails(user) {
  const panel = element('personalDetailsPanel');

  if (!panel) return;

  if (!user) {
    panel.classList.add('hidden');
    return;
  }

  const metadata = user.user_metadata || {};

  // Registered name and surname are always read-only.
  const firstName = element('profileFirstName');
  const lastName = element('profileLastName');

  if (firstName) {
    firstName.value = metadata.first_name || '';
    firstName.readOnly = true;
  }

  if (lastName) {
    lastName.value = metadata.last_name || '';
    lastName.readOnly = true;
  }

  // Contact details are read-only until Edit is selected.
  const phone = element('profilePhone');
  const email = element('profileEmail');

  if (phone) {
    phone.value = metadata.phone_number || '';
    phone.readOnly = true;
  }

  if (email) {
    email.value = user.email || '';
    email.readOnly = true;
  }

  setHidden('editPersonalDetailsButton', false);
  setHidden('savePersonalDetailsButton', true);
  setHidden('cancelPersonalDetailsButton', true);

  setText(
    'personalDetailsMessage',
    ''
  );

  const verified = Boolean(
    user.email_confirmed_at || user.confirmed_at
  );

  setText(
    'emailVerificationStatus',
    verified
      ? 'Email address: Verified'
      : 'Email address: Not yet verified'
  );

  setText(
    'accountCreatedDate',
    formatDate(user.created_at)
  );
}


// EDIT BUTTON
element('editPersonalDetailsButton')?.addEventListener(
  'click',
  () => {
    const phone = element('profilePhone');
    const email = element('profileEmail');

    if (phone) phone.readOnly = false;
    if (email) email.readOnly = false;

    // Name and surname must never become editable.
    if (element('profileFirstName')) {
      element('profileFirstName').readOnly = true;
    }

    if (element('profileLastName')) {
      element('profileLastName').readOnly = true;
    }

    setHidden('editPersonalDetailsButton', true);
    setHidden('savePersonalDetailsButton', false);
    setHidden('cancelPersonalDetailsButton', false);

    setText('personalDetailsMessage', '');

    phone?.focus();
  }
);


// CANCEL BUTTON
element('cancelPersonalDetailsButton')?.addEventListener(
  'click',
  async () => {
    const { data, error } =
      await supabaseClient.auth.getUser();

    if (error) {
      console.error('Could not reload account details:', error);
      return;
    }

    if (data.user) {
      renderPersonalDetails(data.user);
    }
  }
);


// =========================================================
// SAVE PERSONAL DETAILS
// =========================================================

element('personalDetailsForm')?.addEventListener(
  'submit',
  async (event) => {
    event.preventDefault();

    const button = element('savePersonalDetailsButton');
    const message = element('personalDetailsMessage');

    const enteredPhone =
      element('profilePhone')?.value.trim() || '';

    const newEmail =
      element('profileEmail')?.value.trim() || '';

    if (message) message.textContent = '';

    if (!newEmail) {
      if (message) {
        message.textContent =
          'Please enter your email address.';
      }
      return;
    }

    if (enteredPhone.length > 30) {
      if (message) {
        message.textContent =
          'Your phone number must be no longer than 30 characters.';
      }
      return;
    }

    // Convert South African numbers to +27 format.
    let phone = null;

    if (enteredPhone) {
      const digits = enteredPhone.replace(/\D/g, '');

      if (/^0[6-8][0-9]{8}$/.test(digits)) {
        phone = '+27' + digits.substring(1);

      } else if (/^27[6-8][0-9]{8}$/.test(digits)) {
        phone = '+' + digits;

      } else if (/^\+27[6-8][0-9]{8}$/.test(enteredPhone)) {
        phone = enteredPhone;

      } else {
        if (message) {
          message.textContent =
            'Please enter a valid South African mobile number, for example 0612345678 or +27612345670.';
        }
        return;
      }
    }

    if (button) button.disabled = true;

    if (message) {
      message.textContent = 'Saving your details…';
    }

    try {
      const { data: userData, error: userError } =
        await supabaseClient.auth.getUser();

      if (userError) throw userError;

      const user = userData.user;

      if (!user) {
        throw new Error('Please sign in again.');
      }

      // Save the normalised phone number.
      // The Supabase Auth database trigger automatically
      // synchronises this information with profiles.
      const updates = {
        data: {
          ...user.user_metadata,
          phone_number: phone || ''
        }
      };

      const emailChanged =
        newEmail.toLowerCase() !==
        (user.email || '').toLowerCase();

      if (emailChanged) {
        updates.email = newEmail;
      }

      const { error: updateError } =
        await supabaseClient.auth.updateUser(updates);

      if (updateError) throw updateError;

      if (emailChanged) {
        if (message) {
          message.textContent =
            'Your phone number has been saved. Please check your email for confirmation instructions to complete your email address change.';
        }
      } else {
        if (message) {
          message.textContent =
            'Your contact details have been saved successfully.';
        }
      }

      // Reload the latest account information.
      await refreshAccount();

    } catch (error) {
      console.error(
        'Could not update personal details:',
        error
      );

      if (message) {
        if (
          error.code === '23505' ||
          error.message?.toLowerCase().includes(
            'duplicate key'
          )
        ) {
          message.textContent =
            'This phone number is already registered to another account. Please use a different number.';
        } else {
          message.textContent =
            error.message ||
            'Could not save your details. Please try again.';
        }
      }

    } finally {
      if (button) button.disabled = false;
    }
  }
);


/* =========================================================
   CHANGE ACCOUNT PASSWORD
   ========================================================= */

element('changePasswordForm')?.addEventListener(
  'submit',
  async (event) => {
    event.preventDefault();

    const button = element('changePasswordButton');
    const message = element('changePasswordMessage');

    const password =
      element('newAccountPassword')?.value || '';

    const confirmation =
      element('confirmNewAccountPassword')?.value || '';

    if (message) message.textContent = '';

    if (password.length < 8) {
      if (message) {
        message.textContent =
          'Your new password must contain at least 8 characters.';
      }
      return;
    }

    if (password !== confirmation) {
      if (message) {
        message.textContent =
          'Your new passwords do not match.';
      }
      return;
    }

    if (button) button.disabled = true;

    if (message) {
      message.textContent = 'Updating your password…';
    }

    try {
      const { data } =
        await supabaseClient.auth.getSession();

      if (!data.session) {
        throw new Error('Please sign in again.');
      }

      const { error } =
        await supabaseClient.auth.updateUser({
          password
        });

      if (error) throw error;

      element('changePasswordForm')?.reset();

      if (message) {
        message.textContent =
          'Your password has been updated successfully.';
      }

    } catch (error) {
      console.error('Could not update password:', error);

      if (message) {
        message.textContent =
          error.message ||
          'Could not update your password. Please try again.';
      }

    } finally {
      if (button) button.disabled = false;
    }
  }
);


/* =========================================================
   REFERRAL DASHBOARD
   ========================================================= */

function setReferralMessage(message) {
  setText('referralMessage', message);
}

function clearReferralDashboard(
  message = 'Sign in to access your personal referral link.'
) {  // Cancel any older referral dashboard request.
  referralRequestNumber++;
  const linkInput = element('referralLink');

  if (linkInput) {
    linkInput.value = '';
    linkInput.placeholder =
      'Sign in to generate your referral link';
  }

  if (element('copyReferralLinkButton')) {
    element('copyReferralLinkButton').disabled = true;
  }

  if (element('shareReferralLinkButton')) {
    element('shareReferralLinkButton').disabled = true;
  }

  setText('successfulReferralCount', '0');
  setText('referralRewardCount', '0');
  setText('availableReferralRewardCount', '0');

  setReferralMessage(message);

  const rewardsList = element('referralRewardsList');

  if (rewardsList) {
    rewardsList.replaceChildren(
      makeParagraph('Sign in to view your free entries and rewards.')
    );
  }

  setHidden('referralClaimSection', true);

  const rewardSelect = element('referralRewardSelect');

  if (rewardSelect) {
    rewardSelect.replaceChildren(
      new Option('No available rewards', '')
    );
    rewardSelect.disabled = true;
  }

  if (element('referralCompetitionSelect')) {
    populateReferralCompetitionSelect([]);
  }

  if (element('claimReferralRewardButton')) {
    element('claimReferralRewardButton').disabled = true;
  }

  setText(
    'referralClaimMessage',
    'Sign in to view your referral rewards.'
  );
}

function populateReferralCompetitionSelect(competitions) {
  const select = element('referralCompetitionSelect');

  if (!select) return;

  const previousValue = select.value;

  select.replaceChildren(
    new Option(
      competitions.length
        ? 'Choose a competition'
        : 'No open competitions',
      ''
    )
  );

  competitions.forEach((competition) => {
    select.add(
      new Option(
        competition.name,
        competition.id
      )
    );
  });

  if (
    previousValue &&
    competitions.some(
      item => String(item.id) === previousValue
    )
  ) {
    select.value = previousValue;
  }

  select.disabled = competitions.length === 0;
}

async function loadMyReferralDashboard(user) {
  const requestNumber = ++referralRequestNumber;

  if (!user) {
    clearReferralDashboard();
    return;
  }

  setReferralMessage('Loading your referral details…');

  setText(
    'referralClaimMessage',
    'Your referral rewards are being checked.'
  );

  try {
    const {
      data: referralCode,
      error: codeError
    } = await supabaseClient.rpc('get_my_referral_code');

    if (codeError) throw codeError;

    if (
      typeof referralCode !== 'string' ||
      !/^PP-[A-Z0-9]{12}$/.test(referralCode)
    ) {
      throw new Error(
        'The referral code returned by the server is invalid.'
      );
    }

    const referralUrl = new URL(SITE_URL);
    referralUrl.searchParams.set('ref', referralCode);

    const linkInput = element('referralLink');

    if (linkInput) {
      linkInput.value = referralUrl.toString();
      linkInput.placeholder = '';
    }

    if (element('copyReferralLinkButton')) {
      element('copyReferralLinkButton').disabled = false;
    }

    if (element('shareReferralLinkButton')) {
      element('shareReferralLinkButton').disabled = false;
    }

    const {
      data: referrals,
      error: referralsError
    } = await supabaseClient
      .from('referrals')
      .select('id, status')
      .eq('referrer_user_id', user.id);

    if (referralsError) throw referralsError;

    const {
      data: rewards,
      error: rewardsError
    } = await supabaseClient
      .from('referral_rewards')
      .select('id, status, expires_at, created_at')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false });

    if (rewardsError) throw rewardsError;

    if (requestNumber !== referralRequestNumber) return;

    const successfulCount = (referrals || []).filter(
      referral => referral.status === 'qualified'
    ).length;

    const availableRewards = (rewards || []).filter((reward) => {
      return (
        reward.status === 'available' &&
        reward.expires_at &&
        new Date(reward.expires_at).getTime() > Date.now()
      );
    });

    setText(
      'successfulReferralCount',
      String(successfulCount)
    );

    setText(
      'referralRewardCount',
      String((rewards || []).length)
    );

    setText(
      'availableReferralRewardCount',
      String(availableRewards.length)
    );

    const rewardsList = element('referralRewardsList');

    if (rewardsList) {
      rewardsList.replaceChildren();

      if (!rewards?.length) {
        rewardsList.appendChild(
          makeParagraph('You have not earned a referral reward yet.')
        );
      } else {
        
rewards.forEach((reward) => {
  const item = document.createElement('article');
  item.className = 'history-card';

  const isExpired =
    reward.status === 'available' &&
    reward.expires_at &&
    new Date(reward.expires_at).getTime() <= Date.now();

  const displayStatus = isExpired
    ? 'expired'
    : (reward.status || 'Unavailable');

  const status = document.createElement('p');
  status.className = `reward-status reward-status-${displayStatus.toLowerCase()}`;
  status.textContent = `Reward status: ${displayStatus}`;

  const expiry = document.createElement('p');
  expiry.textContent = reward.expires_at
    ? `${isExpired ? 'Expired' : 'Expires'}: ${formatDate(reward.expires_at)}`
    : 'Expiry date unavailable';

  item.append(status, expiry);
  rewardsList.appendChild(item);
});
   }
 }
    const rewardSelect = element('referralRewardSelect');

    if (rewardSelect) {
      rewardSelect.replaceChildren(
        new Option(
          availableRewards.length
            ? 'Choose an available reward'
            : 'No available rewards',
          ''
        )
      );

      availableRewards.forEach((reward) => {
        rewardSelect.add(
          new Option(
            `Free entry — expires ${formatDate(reward.expires_at)}`,
            reward.id
          )
        );
      });

      rewardSelect.disabled = availableRewards.length === 0;
    }
setHidden('referralClaimSection', false);
    setReferralMessage(
      'Your personal referral link is ready to share.'
    );

    setText(
  'referralClaimMessage',
  availableRewards.length
    ? 'Choose an available reward and an open competition, then complete all ten visual challenge tasks to claim your free entry.'
    : 'You are signed in. Refer a friend to earn a free entry. Once a reward is available, you can use it to enter an open competition for free.'
);

    updateReferralClaimButton();

  } catch (error) {
    if (requestNumber !== referralRequestNumber) return;

    console.error('Could not load referral dashboard:', error);

    setReferralMessage(
      error.message ||
      'We could not load your referral details. Please try again.'
    );

    setText(
      'referralClaimMessage',
      'We could not load your referral rewards. Please try again.'
    );
  }
}


function updateReferralClaimButton() {
  const button = element('claimReferralRewardButton');
  const rewardSelect = element('referralRewardSelect');
  const competitionSelect = element('referralCompetitionSelect');

  if (!button || !rewardSelect || !competitionSelect) {
    return;
  }

  const rewardId = rewardSelect.value;
  const competitionId = competitionSelect.value;

  button.disabled = !rewardId || !competitionId;

  if (button.disabled) {
    button.textContent = 'Claim Free Entry';
  } else {
    button.textContent = 'Start Free Entry Challenge';
  }
}

/* =========================================================
   START REFERRAL FREE-ENTRY CHALLENGE
   ========================================================= */

element('referralRewardSelect')
  ?.addEventListener('change', updateReferralClaimButton);

element('referralCompetitionSelect')
  ?.addEventListener('change', updateReferralClaimButton);

element('claimReferralRewardButton')
  ?.addEventListener('click', async () => {
    const button = element('claimReferralRewardButton');
    const rewardSelect = element('referralRewardSelect');
    const competitionSelect = element('referralCompetitionSelect');

    const rewardId = rewardSelect?.value;
    const competitionId = competitionSelect?.value;

    if (!rewardId || !competitionId) {
      setText(
        'referralClaimMessage',
        'Please select an available reward and an open competition.'
      );
      return;
    }

    if (button) {
      button.disabled = true;
      button.textContent = 'Opening challenge…';
    }

    const competitionName =
      competitionSelect.options[
        competitionSelect.selectedIndex
      ]?.text || 'Competition';

    setText(
      'referralClaimMessage',
      'Your free-entry challenge is being prepared. Complete all ten tasks to claim your reward.'
    );

    await startCompetitionGame(
      competitionId,
      competitionName,
      'referral',
      rewardId
    );

    if (!activeGameAttempt) {
      updateReferralClaimButton();
    }
  });
/* =========================================================
   CHECK CUSTOMER ACCOUNT STATUS
   ========================================================= */

async function checkMyAccountStatus() {
  try {
    const { data, error } = await supabaseClient.rpc(
      'get_my_account_status'
    );

    if (error) {
  console.error(
    'Could not check customer account status:',
    error
  );

  alert(
    'We could not verify your account status. Please try signing in again shortly.'
  );

  await supabaseClient.auth.signOut();

  accountPauseHandling = false;

  return true;
}

const accountStatus = data?.[0]?.status || 'active';

const pauseReason =
  data?.[0]?.pause_reason?.trim() ||
  'Please contact our support team for assistance.';

   if (accountStatus !== 'paused') {
  return false;
}

if (accountPauseHandling) {
  return true;
}

accountPauseHandling = true;

    stopIdleLogout();

    alert(
  `Your account has temporarily been paused.

Reason: ${pauseReason}

You cannot participate in competitions or make new entries while your account is paused.

For further assistance,Please contact Customer support.`
);

    await supabaseClient.auth.signOut();

accountPauseHandling = false;

localStorage.removeItem(ACTIVITY_STORAGE_KEY);
    sessionStorage.removeItem(CHECKOUT_STORAGE_KEY);

    updateAccountInterface(null);
    clearReferralDashboard();

    const history = element('entryHistory');

    if (history) {
      history.replaceChildren(
        makeParagraph(
          'Your account is currently paused. Please contact support for assistance.'
        )
      );
    }

    setText(
  'accountStatus',
  `Your account is paused. Reason: ${pauseReason} For assistance, Please contact Customer Support.`
);

    return true;

  } catch (error) {
  console.error(
    'Account status check failed:',
    error
  );

  stopIdleLogout();

  alert(
    'We could not verify your account status. Please sign in again shortly. If the problem continues, contact info@pixelpickcustomer.co.za.'
  );

  await supabaseClient.auth.signOut();

  localStorage.removeItem(ACTIVITY_STORAGE_KEY);
  sessionStorage.removeItem(CHECKOUT_STORAGE_KEY);

  updateAccountInterface(null);
  clearReferralDashboard();

  const history = element('entryHistory');

  if (history) {
    history.replaceChildren(
      makeParagraph(
        'We could not verify your account status. Please try signing in again shortly.'
      )
    );
  }

  return true;
}
}

/* =========================================================
   REFRESH ACCOUNT AND HISTORY
   ========================================================= */

async function refreshAccount() {
  try {
    const { data, error } =
      await supabaseClient.auth.getSession();

    if (error) throw error;

    updateAccountInterface(data.session);

    if (data.session) {
      await Promise.all([
        loadMyHistory(),
        loadMyReferralDashboard(data.session.user)
      ]);

    } else {
      const history = element('entryHistory');

      if (history) {
        history.replaceChildren(
          makeParagraph('Sign in to view your history.')
        );
      }

      clearReferralDashboard();
    }

  } catch (error) {
    console.error('Could not refresh account:', error);

    setText(
      'accountStatus',
      'Could not check your account. Please refresh.'
    );
  }
}

/* =========================================================
   REGISTRATION AND SIGN-IN
   ========================================================= */

element('accountForm')?.addEventListener(
  'submit',
  async (event) => {
    event.preventDefault();

    const email = element('accountEmail')?.value.trim();
    const password = element('accountPassword')?.value;

    const firstName =
      element('accountFirstName')?.value.trim();

    const lastName =
      element('accountLastName')?.value.trim();

    const phone =
      element('accountPhone')?.value.trim() || '';

    const confirmPassword =
      element('accountConfirmPassword')?.value;

    const submit = document.querySelector(
      '#accountForm button[type="submit"]'
    );

    if (!email || !password) {
      showAccountMessage(
        'Enter your email address and password.'
      );
      return;
    }

    if (submit) submit.disabled = true;

    showAccountMessage('Please wait…');

    let captchaUsed = false;

    try {
      if (accountMode === 'signup') {
        if (!firstName || !lastName) {
          throw new Error(
            'Please enter your first name and surname.'
          );
        }

        if (firstName.length > 80 || lastName.length > 80) {
          throw new Error(
            'Your first name and surname must each be no longer than 80 characters.'
          );
        }

        if (phone.length > 30) {
          throw new Error(
            'Your phone number must be no longer than 30 characters.'
          );
        }

        // Convert the phone number to South African +27 format.
        let normalizedPhone = '';

        if (phone) {
          const digits = phone.replace(/\D/g, '');

          if (/^0[6-8][0-9]{8}$/.test(digits)) {
            normalizedPhone = '+27' + digits.substring(1);

          } else if (/^27[6-8][0-9]{8}$/.test(digits)) {
            normalizedPhone = '+' + digits;

          } else if (/^\+27[6-8][0-9]{8}$/.test(phone)) {
            normalizedPhone = phone;

          } else {
            throw new Error(
              'Please enter a valid South African mobile number, for example 0682549716 or +27682549716.'
            );
          }
        }

        // Check whether this cellphone number is already registered.
        if (normalizedPhone) {
          const { data: phoneAvailable, error: phoneCheckError } =
            await supabaseClient.rpc(
              'is_phone_number_available',
              {
                p_phone: normalizedPhone
              }
            );

          if (phoneCheckError) {
            throw new Error(
              'We could not verify your cellphone number. Please try again.'
            );
          }

          if (phoneAvailable !== true) {
            throw new Error(
              'This cellphone number is already registered to another Pixel Pick account. Please use a different number.'
            );
          }
        }

        if (password.length < 8) {
          throw new Error(
            'Your password must contain at least 8 characters.'
          );
        }

        if (!confirmPassword) {
          throw new Error('Please confirm your password.');
        }

        if (password !== confirmPassword) {
          throw new Error(
            'Your passwords do not match. Please check and try again.'
          );
        }

        const pendingReferralCode =
          sessionStorage.getItem(PENDING_REFERRAL_STORAGE_KEY);

        const signupMetadata = {
          first_name: firstName,
          last_name: lastName,
          phone_number: normalizedPhone
        };

        if (
          pendingReferralCode &&
          /^PP-[A-Z0-9]{12}$/.test(pendingReferralCode)
        ) {
          signupMetadata.referral_code = pendingReferralCode;
        }

        const captchaToken = await getTurnstileToken();
        captchaUsed = true;

        const { data, error } =
          await supabaseClient.auth.signUp({
            email,
            password,
            options: {
              emailRedirectTo: `${SITE_URL}/?email-verified=true`,
              data: signupMetadata,
              captchaToken
            }
          });

        if (error) {
          if (
            error.message?.toLowerCase().includes(
              'already registered'
            ) ||
            error.message?.toLowerCase().includes(
              'already exists'
            )
          ) {
            throw new Error(
              'This email address is already registered. Please sign in instead, or use Forgot Password if you cannot remember your password.'
            );
          }

          throw error;
        }

        if (
          data.user &&
          data.user.identities &&
          data.user.identities.length === 0
        ) {
          showAccountMessage(
            'This email address is already registered. Please sign in instead, or use Forgot Password if you cannot remember your password.'
          );

          return;
        }

       localStorage.removeItem(CHECKOUT_STORAGE_KEY);

gamePaymentBusy = false;

// Restart the inactivity timer after returning from PayFast.
scheduleIdleLogout();

// Restart the inactivity timer after returning from PayFast.
scheduleIdleLogout();

        if (data.session) {
          showAccountMessage(
            'Your account has been created successfully.'
          );

          await refreshAccount();
          finishSuccessfulAuthentication();

        } else {
          if (element('accountPassword')) {
            element('accountPassword').value = '';
          }

          if (element('accountConfirmPassword')) {
            element('accountConfirmPassword').value = '';
          }

          showAccountMessage(
            'Registration successful! Please check your email and click the confirmation link before signing in. Also check your spam folder.'
          );
        }

      } else {
        const captchaToken = await getTurnstileToken();
        captchaUsed = true;

        const { error } =
          await supabaseClient.auth.signInWithPassword({
            email,
            password,
            options: {
              captchaToken
            }
          });

        if (error) throw error;

        showAccountMessage('Signed in successfully.');

        await refreshAccount();
        finishSuccessfulAuthentication();
      }

    } catch (error) {
      console.error(
        'Account registration or sign-in failed:',
        error
      );

      
const errorCode = error.code || '';
const errorMessage = (error.message || '').toLowerCase();

if (
  accountMode === 'signin' &&
  (
    errorCode === 'invalid_credentials' ||
    errorCode === 'user_not_found' ||
    errorMessage.includes('invalid login credentials')
  )
) {
  showAccountMessage(
    'We couldn’t sign you in. Please check your email address and password, or contact our support team for assistance.'
  );
} else {
  showAccountMessage(
    error.message || 'Could not complete the request.'
  );
}


    } finally {
      if (captchaUsed) {
        resetTurnstileWidget();
      }

      const { data } =
        await supabaseClient.auth.getSession();

      if (submit) {
        submit.disabled = Boolean(data.session);
      }
    }
  }
);

/* =========================================================
   SIGN OUT
   ========================================================= */

async function signOutAccount(reason = 'manual') {
  stopIdleLogout();

  const { error } =
    await supabaseClient.auth.signOut();

  if (error) {
    showAccountMessage(
      'Could not sign out. Please try again.'
    );
    return;
  }

  localStorage.removeItem(ACTIVITY_STORAGE_KEY);
  localStorage.removeItem(CHECKOUT_STORAGE_KEY);

  accountMode = 'signin';

  element('accountForm')?.reset();

  setText('accountTitle', 'Sign in');
  setText(
    'accountModeButton',
    'Need an account? Register'
  );

  const submit = document.querySelector(
    '#accountForm button[type="submit"]'
  );

  if (submit) {
    submit.textContent = 'Sign in';
    submit.disabled = false;
  }

  if (element('accountEmail')) {
    element('accountEmail').disabled = false;
  }

  if (element('accountPassword')) {
    element('accountPassword').disabled = false;
  }

  updateAccountInterface(null);
  clearReferralDashboard();

  showAccountMessage(
    reason === 'inactivity'
      ? ''
      : 'You have signed out.'
  );

  closeAccount();
  closeNavigationMenu();

  const history = element('entryHistory');

  if (history) {
    history.replaceChildren(
      makeParagraph('Sign in to view your history.')
    );
  }
}
/* =========================================================
   ACCOUNT HISTORY
   ========================================================= */

async function loadMyHistory() {
  const history = element('entryHistory');

  if (!history) return;

  const requestNumber = ++historyRequestNumber;

  history.replaceChildren(
    makeParagraph('Loading your history…')
  );

  try {
    const result = await callEdgeFunction(
      ACCOUNT_HISTORY_URL,
      { action: 'list' }
    );

    if (requestNumber !== historyRequestNumber) return;

    if (!result.ok || !Array.isArray(result.items)) {
      throw new Error(
        'The account history service is not ready yet.'
      );
    }
    // Notify the customer about late-approved payments.
    const lateApprovals = Array.isArray(result.late_approvals)
      ? result.late_approvals
      : [];

    const newLateApprovals = lateApprovals.filter(order => {
      if (!order?.id) return false;

      const notificationKey =
        `pixelPickLateApprovalNotified_${order.id}`;

      return localStorage.getItem(notificationKey) !== 'shown';
    });

    if (newLateApprovals.length > 0) {
      const references = newLateApprovals
        .map(order => order.payment_reference)
        .filter(Boolean);

      const referenceMessage = references.length > 0
        ? `\nPayment Reference(s): ${references.join(', ')}`
        : '';

      const approvalMessage = newLateApprovals.length === 1
        ? 'Your late payment has been verified and your competition entry is now confirmed.'
        : `${newLateApprovals.length} late payments have been verified and your competition entries are now confirmed.`;

      newLateApprovals.forEach(order => {
        localStorage.setItem(
          `pixelPickLateApprovalNotified_${order.id}`,
          'shown'
        );
      });

      alert(
        `Late Payment Approved!\n\n${approvalMessage}${referenceMessage}`
      );
           // Notify the customer about normal approvals and rejections.
    const paymentDecisions = Array.isArray(result.payment_decisions)
      ? result.payment_decisions
      : [];

    // Keep only the latest decision for each payment order.
    const latestDecisions = new Map();

    paymentDecisions.forEach(decision => {
      if (
        decision?.payment_order_id &&
        !latestDecisions.has(decision.payment_order_id)
      ) {
        latestDecisions.set(decision.payment_order_id, decision);
      }
    });

    const newPaymentDecisions = [...latestDecisions.values()]
      .filter(decision => {
        const notificationKey =
          `pixelPickPaymentDecisionNotified_${decision.payment_order_id}`;

        return localStorage.getItem(notificationKey) !== 'shown';
      });

    if (newPaymentDecisions.length > 0) {
      const messages = newPaymentDecisions.map(decision => {
        const reference = decision.payment_reference
          ? `Reference: ${decision.payment_reference}`
          : 'Payment reference unavailable';

        if (decision.action === 'approved') {
          return `PAYMENT CONFIRMED\n${reference}\nYour payment has been verified and your competition entry is confirmed.`;
        }

        if (decision.action === 'rejected') {
          const reason = decision.rejection_reason
            ? `\nReason: ${decision.rejection_reason}`
            : '';

          return `PAYMENT NOT CONFIRMED\n${reference}${reason}\nYour payment was not approved. Please contact Pixel Pick Support if you need assistance.`;
        }

        return null;
      }).filter(Boolean);

      newPaymentDecisions.forEach(decision => {
        localStorage.setItem(
          `pixelPickPaymentDecisionNotified_${decision.payment_order_id}`,
          'shown'
        );
      });

      if (messages.length > 0) {
        alert(messages.join('\n\n--------------------\n\n'));
      }
    }
    }
    history.replaceChildren();

    if (result.items.length === 0) {
      history.appendChild(
        makeParagraph(
          'No challenge attempts or competition entries were found for your account.'
        )
      );
      return;
    }

    result.items.forEach((item) => {
      const card = document.createElement('article');
      card.className = 'history-card';

      const title = document.createElement('h3');
      title.textContent =
        item.competition_name || 'Competition';

      const kind = document.createElement('p');
      kind.textContent =
        item.record_type === 'entry'
          ? 'Competition entry'
          : 'Skill challenge';

      const status = document.createElement('p');
      status.textContent =
        `Status: ${item.status || 'Unavailable'}`;

      const date = document.createElement('p');
      date.textContent =
        `Date: ${formatDate(item.created_at)}`;

      card.append(title, kind, status, date);

      if (item.entry_number != null) {
        const number = document.createElement('p');
        number.textContent =
          `Entry number: ${item.entry_number}`;

        card.appendChild(number);
      }

      const entryId = item.entry_id || item.id;
      const isEntry = item.record_type === 'entry';

      const entryStatus =
        String(item.status || '').toLowerCase();

      const isEligibleEntry =
        isEntry &&
        entryId &&
        (
          entryStatus === 'paid' ||
          entryStatus === 'completed' ||
          entryStatus === 'success' ||
          item.entry_type === 'referral' ||
          item.payment_status === 'paid'
        );

      if (isEligibleEntry) {
        const playButton = document.createElement('button');

        playButton.type = 'button';
        playButton.className = 'cta';
        playButton.textContent = 'Play competition';

        playButton.addEventListener('click', () => {
          startCompetitionGame(
            String(entryId),
            item.competition_name || 'Competition',
            'entry'
          );
        });

        card.appendChild(playButton);
      }

      history.appendChild(card);
    });

  } catch (error) {
    if (requestNumber !== historyRequestNumber) return;

    console.info(
      'Account history is not available yet:',
      error.message
    );

    history.replaceChildren(
      makeParagraph(
        'Your history is temporarily unavailable. Please try again later.'
      )
    );
  }
}

/* =========================================================
   CLEAR HISTORY
   ========================================================= */

function openClearHistoryModal() {
  const historyModal = element('clearHistoryModal');

  if (!historyModal) return;

  setText('clearHistoryMessage', '');
  historyModal.classList.remove('hidden');
}

function closeClearHistoryModal() {
  element('clearHistoryModal')?.classList.add('hidden');
  setText('clearHistoryMessage', '');
}

async function confirmClearHistory() {
  const button = element('confirmClearHistoryButton');
  const message = element('clearHistoryMessage');

  if (button) {
    button.disabled = true;
    button.textContent = 'Clearing history…';
  }

  if (message) {
    message.textContent =
      'Please wait while your history is cleared…';
  }

  try {
    const result = await callEdgeFunction(
      ACCOUNT_HISTORY_URL,
      { action: 'clear' }
    );

    if (!result.ok) {
      throw new Error(
        result.error || 'Could not clear your history.'
      );
    }

    closeClearHistoryModal();
    await loadMyHistory();

    setText(
      'entryText',
      'Your account history has been cleared from your account view. Your original entry and payment records remain securely retained.'
    );

  } catch (error) {
    console.error('Could not clear account history:', error);

    if (message) {
      message.textContent =
        error.message ||
        'Could not clear your history. Please try again.';
    }

  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = 'Yes, Clear History';
    }
  }
}

element('clearHistoryButton')
  ?.addEventListener('click', openClearHistoryModal);

element('cancelClearHistoryButton')
  ?.addEventListener('click', closeClearHistoryModal);

element('closeClearHistoryModal')
  ?.addEventListener('click', closeClearHistoryModal);

element('confirmClearHistoryButton')
  ?.addEventListener('click', confirmClearHistory);

element('clearHistoryModal')
  ?.addEventListener('click', (event) => {
    if (event.target === element('clearHistoryModal')) {
      closeClearHistoryModal();
    }
  });

document.addEventListener('keydown', (event) => {
  if (
    event.key === 'Escape' &&
    !element('clearHistoryModal')?.classList.contains('hidden')
  ) {
    closeClearHistoryModal();
  }
});
/* =========================================================
   TEN-TASK VISUAL GAME
   ========================================================= */

const GAME_OBJECT_ICONS = {
  sneaker: '👟',
  shoe: '👟',
  cap: '🧢',
  ball: '⚽',
  watch: '⌚',
  bag: '👜',
  sunglasses: '🕶️',
  hat: '🎩',
  backpack: '🎒'
};

const GAME_COLOUR_NAMES = {
  red: 'Red',
  blue: 'Blue',
  green: 'Green',
  yellow: 'Yellow'
};

function gameElement(id) {
  return document.getElementById(id);
}

function setGameStatus(message) {
  const node = gameElement('gameStatus');

  if (node) {
    node.textContent = message;
    node.classList.remove('pending-checkout-warning');
  }
}
function showPendingCheckoutWarning() {
  const node = gameElement('gameStatus');

  if (!node) return;

  node.textContent =
    'Please complete your previous checkout before proceeding with another entry. Your previous competition entry is saved. You can continue with its payment below.';

  node.classList.add('pending-checkout-warning');
}
function clearGameCountdown() {
  if (gameCountdownInterval) {
    clearInterval(gameCountdownInterval);
    gameCountdownInterval = null;
  }
}


function closeCompetitionGame() {
  gameElement('competitionGame')?.classList.add('hidden');

  clearGameCountdown();
     stopBankTransferStatusChecks();
   // Keep the pending checkout protection active after closing the game.
scheduleIdleLogout();

  gameSubmitting = false;
  gamePaymentBusy = false;

  activeGameAttempt = null;
  activeGameTasks = [];
  activeGameCompletedTaskIds = [];
  activeGameEntryId = null;
  activeGameCompetitionId = null;
  activeGameNeedsPayment = false;

  // Reset referral challenge information.
  activeGameMode = 'entry';
  activeReferralRewardId = null;
  activeReferralRewardRedeemed = false;

  const payButton = gameElement('gamePayButton');

  if (payButton) {
    payButton.disabled = false;
    payButton.textContent = 'Checkout';
  }

  // Allow the customer to try again if their reward is still available.
  updateReferralClaimButton();

  loadMyHistory();
}


function normaliseOptions(options) {
  if (!Array.isArray(options)) return [];

  return options.map((option, index) => {
    if (
      typeof option === 'string' ||
      typeof option === 'number'
    ) {
      return {
        key: ['A', 'B', 'C', 'D'][index],
        label: String(option)
      };
    }

    const key = String(
      option.key ||
      option.answer_key ||
      option.id ||
      option.label ||
      ['A', 'B', 'C', 'D'][index]
    ).toUpperCase();

    const label = String(
      option.text ??
      option.value ??
      option.answer ??
      option.label ??
      option.key ??
      ''
    );

    return { key, label };
  }).filter(option => option.key && option.label);
}

function renderGameGrid(grid) {
  const host = gameElement('gameObjectGrid');

  if (!host) {
    setGameStatus(
      'The game board is unavailable. Please contact support.'
    );
    return false;
  }

  host.replaceChildren();

  if (!Array.isArray(grid) || !grid.length) {
    host.appendChild(
      makeParagraph(
        'This task has no visual board data. Please contact support before continuing.'
      )
    );

    return false;
  }

  grid.forEach((item) => {
    const tile = document.createElement('div');
    tile.className = 'game-object-tile';

    const colour = String(
      item.colour || item.color || 'grey'
    ).toLowerCase();

    const object = String(
      item.object || 'item'
    ).toLowerCase();

    const icon = document.createElement('span');
    icon.className = 'game-object-icon';
    icon.textContent =
      GAME_OBJECT_ICONS[object] || '◆';

    const caption = document.createElement('span');
    caption.className = 'game-object-caption';

    caption.textContent =
      `${GAME_COLOUR_NAMES[colour] || colour} ${object}`;

    tile.dataset.colour = colour;

    tile.append(icon, caption);
    host.appendChild(tile);
  });

  return true;
}

function currentUnansweredTask() {
  return activeGameTasks.find(task =>
    !activeGameCompletedTaskIds.includes(task.id)
  );
}


/* =========================================================
   SHOW GAME COMPLETION AND PAYMENT PANEL
   ========================================================= */

function showGamePaymentPanel() {
  setHidden('gameTaskCard', true);
  setHidden('gameCompletePanel', false);

  const policyCheckbox = gameElement('checkoutPolicyAccepted');
  const policyMessage = gameElement('checkoutPolicyMessage');

  if (policyCheckbox) {
    policyCheckbox.checked = false;
  }

  if (policyMessage) {
    policyMessage.textContent = '';
  }

  setHidden(
    'gamePaymentPanel',
    !activeGameNeedsPayment
  );
  setText('gameProgressText', '10 of 10 complete');
  setText('gameTimerText', 'Challenge completed');

  const progressBar = gameElement('gameProgressBar');

  if (progressBar) {
    progressBar.style.width = '100%';
  }

  const progressTrack = document.querySelector(
    '.game-progress-track'
  );

  if (progressTrack) {
    progressTrack.setAttribute('aria-valuenow', '10');
  }

  setText(
    'gameFinalSummary',
    'All ten answers have been saved. Your score and answers will remain hidden while the competition is in progress.'
  );

  // Successful referral reward.
  if (
    activeGameMode === 'referral' &&
    activeReferralRewardRedeemed
  ) {
    setHidden('gamePaymentPanel', true);

    setGameStatus(
      'Congratulations! Your referral reward has been successfully redeemed. Your competition entry is confirmed. Amount charged: R0.00.'
    );

    return;
  }

  // Referral attempt not yet successfully redeemed.
  if (activeGameMode === 'referral') {
    setHidden('gamePaymentPanel', true);

    setGameStatus(
      'Your challenge has been submitted, but your free referral entry has not yet been confirmed. Please try redeeming your reward again while it is still valid.'
    );

    return;
  }

    // Normal paid competition entry.
  if (activeGameNeedsPayment) {
    setGameStatus(
      'Your challenge is complete. Complete payment within the time shown to confirm this entry.'
    );

    // Start inactivity protection using the original server deadline.
    const paymentDeadline = new Date(
      activeGameAttempt?.payment_expires_at || ''
    ).getTime();

    if (
      Number.isFinite(paymentDeadline) &&
      paymentDeadline > Date.now()
    ) {
      const checkoutStartedAt =
        paymentDeadline - GAME_PAYMENT_WINDOW_MS;

      localStorage.setItem(
        CHECKOUT_STORAGE_KEY,
        String(checkoutStartedAt)
      );
    } else {
      localStorage.removeItem(CHECKOUT_STORAGE_KEY);
    }

    scheduleIdleLogout();
    startPaymentCountdown();

  } else {
    setHidden('gamePaymentPanel', true);

    setGameStatus(
      'This entry is already paid. Your saved result is ready for competition review.'
    );
  }
}


/* =========================================================
   GAMEPLAY COUNTDOWN — 30 MINUTES
   ========================================================= */

function startGameplayCountdown() {
  clearGameCountdown();

  const timerNode = gameElement('gameTimerText');

  const deadline = new Date(
    activeGameAttempt?.gameplay_expires_at || ''
  ).getTime();

  if (!Number.isFinite(deadline)) {
    if (timerNode) {
      timerNode.textContent = 'Challenge timer unavailable';
    }

    return;
  }

  function updateTimer() {
    const remaining = deadline - Date.now();

    if (remaining <= 0) {
      if (timerNode) {
        timerNode.textContent = '00:00 remaining';
      }

      clearGameCountdown();

      setGameStatus(
        'Your 15-minute challenge period has expired. This attempt can no longer be continued.'
      );

      const optionsHost = gameElement('gameAnswerOptions');

      optionsHost
        ?.querySelectorAll('button')
        .forEach(button => {
          button.disabled = true;
        });

      return;
    }

    const totalSeconds = Math.floor(remaining / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;

    if (timerNode) {
      timerNode.textContent =
        `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')} remaining`;
    }
  }

  updateTimer();

  gameCountdownInterval = setInterval(
    updateTimer,
    1000
  );
}

/* =========================================================
   RENDER CURRENT GAME TASK
   ========================================================= */

function renderCurrentGameTask() {
  const task = currentUnansweredTask();

  const completedCount =
    activeGameCompletedTaskIds.length;

  const progress = Math.min(
    100,
    completedCount * 10
  );

  setText(
    'gameProgressText',
    `Task ${Math.min(completedCount + 1, 10)} of 10`
  );

  const progressBar = gameElement('gameProgressBar');

  if (progressBar) {
    progressBar.style.width = `${progress}%`;
  }

  const progressTrack = document.querySelector(
    '.game-progress-track'
  );

  if (progressTrack) {
    progressTrack.setAttribute(
      'aria-valuenow',
      String(completedCount)
    );
  }

  if (!task) {
    showGamePaymentPanel();
    return;
  }

  setHidden('gameTaskCard', false);
  setHidden('gameCompletePanel', true);
  setHidden('gamePaymentPanel', true);

  const data = task.puzzle_data || {};

  setText(
    'gameTaskNumber',
    `TASK ${task.task_number || completedCount + 1}`
  );

  setText(
    'gameInstruction',
    task.instruction ||
    data.question ||
    'Study the objects and choose the correct answer.'
  );

  // Never display answer correctness, score or accuracy.
  setText('gameAnswerFeedback', '');

  if (!renderGameGrid(data.grid)) {
    setGameStatus(
      'This task could not be displayed safely. Please contact support.'
    );
    return;
  }

  const optionsHost = gameElement('gameAnswerOptions');

  if (!optionsHost) {
    setGameStatus('The answer choices are unavailable.');
    return;
  }

  optionsHost.replaceChildren();

  const options = normaliseOptions(data.options);

  if (options.length !== 4) {
    setGameStatus(
      'This task does not contain four valid answer choices. Please contact support.'
    );
    return;
  }

  options.forEach((option) => {
    const button = document.createElement('button');

    button.type = 'button';
    button.className = 'game-answer-button';
    button.textContent =
      `${option.key}. ${option.label}`;

    button.addEventListener('click', () => {
      submitGameAnswer(task, option.key, button);
    });

    optionsHost.appendChild(button);
  });

  setGameStatus(
    'Choose carefully. You can answer this task only once.'
  );

  startGameplayCountdown();
}


/* =========================================================
   START OR RESUME A GAME
   Supports normal entries, paid competitions and referrals
   ========================================================= */


async function startCompetitionGame(
  id,
  competitionName = 'Competition',
  mode = 'entry',
  rewardId = null
) {
  const { data, error } =
    await supabaseClient.auth.getSession();

  if (error || !data.session) {
    openAccount();

    showAccountMessage(
      'Please sign in to play your competition entry.'
    );

    return;
  }

  // A referral game must have a selected reward.
  if (mode === 'referral' && !rewardId) {
    setText(
      'referralClaimMessage',
      'Please select an available referral reward first.'
    );

    return;
  }

  clearGameCountdown();

  activeGameEntryId = null;
  activeGameCompetitionId = null;
  activeGameAttempt = null;
  activeGameTasks = [];
  activeGameCompletedTaskIds = [];

  activeGameMode = mode;
  activeReferralRewardId =
    mode === 'referral' ? String(rewardId) : null;

  activeReferralRewardRedeemed = false;

  activeGameNeedsPayment = mode === 'competition';

  gameSubmitting = false;
  gamePaymentBusy = false;

  gameElement('competitionGame')?.classList.remove('hidden');

  setText(
    'gameCompetitionTitle',
    competitionName
  );

  setHidden('gameTaskCard', true);
  setHidden('gameCompletePanel', true);
  setHidden('gamePaymentPanel', true);

  setText('gameTimerText', '15:00 remaining');

  const payButton = gameElement('gamePayButton');

  if (payButton) {
    payButton.disabled = false;
    payButton.textContent = 'Checkout';
  }

  setGameStatus(
    'Loading your saved competition attempt…'
  );

  try {
    // Paid competitions and referral entries start
    // using a competition ID. Existing entries use entry ID.
    const requestBody =
      mode === 'competition' || mode === 'referral'
        ? { competition_id: id }
        : { entry_id: id };

    const result = await callEdgeFunction(
      START_COMPETITION_ATTEMPT_URL,
      requestBody
    );

    if (
      !result ||
      result.ok === false ||
      !result.attempt ||
      !result.entry ||
      !Array.isArray(result.tasks) ||
      result.tasks.length !== 10
    ) {
      throw new Error(
        result?.error ||
        'The competition did not return all ten tasks.'
      );
    }

    // -----------------------------------------------------
    // GLOBAL PENDING CHECKOUT
    //
    // If the server finds an existing paid checkout,
    // restore that checkout even if the customer clicked
    // a different competition or a referral challenge.
    // -----------------------------------------------------

    const restoringPendingCheckout =
  result.checkout_locked === true;

if (restoringPendingCheckout) {
  activeGameMode = 'competition';
  activeReferralRewardId = null;
  activeReferralRewardRedeemed = false;
  activeGameNeedsPayment = true;
}
    activeGameEntryId = String(result.entry.id);

    activeGameCompetitionId =
      mode === 'competition' || mode === 'referral'
        ? String(result.competition?.id || id)
        : null;

    setText(
      'gameCompetitionTitle',
      result.competition?.name || competitionName
    );

    activeGameAttempt = result.attempt;
    activeGameTasks = result.tasks;

    activeGameCompletedTaskIds =
      Array.isArray(result.completed_task_ids)
        ? result.completed_task_ids
        : [];

   // A submitted attempt can be resumed.
if (
  activeGameAttempt.status === 'submitted' ||
  activeGameCompletedTaskIds.length === 10
) {
  if (activeGameMode === 'referral') {
    if (activeGameAttempt.status !== 'submitted') {
      throw new Error(
        'Your answers are recorded, but the completed challenge has not yet been confirmed. Please try again.'
      );
    }

    setGameStatus(
      'Your completed challenge has been found. Checking your referral reward…'
    );

    await redeemActiveReferralReward();

  } else {
    activeGameNeedsPayment =
      activeGameMode === 'competition';
  }

  if (restoringPendingCheckout) {
    showPendingCheckoutWarning();

    // The server confirms policy acceptance for this exact entry/attempt.
    // Start checkout before revealing the policy panel to avoid a brief
    // flash of the Terms and Conditions page for already-accepted policies.
    if (result.policy_accepted === true) {
      // The policy panel normally starts the payment countdown.
      // Start it directly here because the panel is intentionally skipped.
      startPaymentCountdown();
      await beginBankTransferPayment(true, true);
    } else {
      // Policies have not been accepted for this exact entry/attempt.
      // Show the policy panel and require the customer to accept them.
      showGamePaymentPanel();
    }
  } else {
    showGamePaymentPanel();
  }

  return;
}
    if (activeGameAttempt.status !== 'in_progress') {
      throw new Error(
        'This attempt is no longer available. Please refresh your history.'
      );
    }

    setHidden('gamePaymentPanel', true);

    renderCurrentGameTask();

  } catch (error) {
    console.error(
      'Could not start competition attempt:',
      error
    );

    if (
      activeGameMode === 'referral' &&
      activeGameAttempt &&
      (
        activeGameAttempt.status === 'submitted' ||
        activeGameCompletedTaskIds.length === 10
      )
    ) {
      setHidden('gameTaskCard', true);
      setHidden('gameCompletePanel', false);
      setHidden('gamePaymentPanel', true);

      setGameStatus(
        (error.message ||
          'Your referral reward could not be confirmed.') +
        ' No payment has been taken. You can close this window and try again while your reward is valid.'
      );

    } else {
      setGameStatus(
        error.message ||
        'Could not start this competition. Please try again.'
      );
    }
  }
}

/* =========================================================
   REDEEM A COMPLETED REFERRAL REWARD
   ========================================================= */

async function redeemActiveReferralReward() {
  if (
    activeGameMode !== 'referral' ||
    !activeReferralRewardId ||
    !activeGameAttempt?.id
  ) {
    throw new Error(
      'The referral reward or challenge information is missing.'
    );
  }

  if (activeReferralRewardRedeemed) {
    return true;
  }

  if (activeGameAttempt.status !== 'submitted') {
    throw new Error(
      'All ten challenge tasks must be submitted before claiming your free entry.'
    );
  }

  setGameStatus(
    'Your ten answers are saved. Verifying your referral reward…'
  );

  const { data, error } = await supabaseClient.rpc(
    'redeem_referral_reward',
    {
      p_reward_id: activeReferralRewardId,
      p_challenge_id: activeGameAttempt.id
    }
  );

  if (error) {
    throw new Error(
      error.message ||
      'We could not redeem your referral reward.'
    );
  }

  if (
    !data ||
    data.ok !== true ||
    data.free_entry !== true ||
    data.amount_charged !== 0
  ) {
    throw new Error(
      data?.message ||
      'The referral reward could not be confirmed. No free entry has been confirmed.'
    );
  }

  // The server has confirmed redemption.
  // Record success before attempting dashboard refreshes.
  activeReferralRewardRedeemed = true;
  activeGameNeedsPayment = false;

  // Refresh referral information without undoing
  // a successful redemption if refreshing fails.
  try {
    const { data: sessionData } =
      await supabaseClient.auth.getSession();

    if (sessionData?.session?.user) {
      await loadMyReferralDashboard(
        sessionData.session.user
      );
    }
  } catch (refreshError) {
    console.error(
      'Reward redeemed, but referral dashboard refresh failed:',
      refreshError
    );
  }

  // Refresh entry history separately.
  try {
    await loadMyHistory();
  } catch (refreshError) {
    console.error(
      'Reward redeemed, but entry history refresh failed:',
      refreshError
    );
  }

  return true;
}

/* =========================================================
   SUBMIT ONE ANSWER
   Supports paid and referral entries
   ========================================================= */

async function submitGameAnswer(
  task,
  answerKey,
  clickedButton
) {
  if (
    gameSubmitting ||
    !activeGameAttempt ||
    activeGameCompletedTaskIds.includes(task.id)
  ) {
    return;
  }

  gameSubmitting = true;

  const optionsHost = gameElement('gameAnswerOptions');

  const buttons = optionsHost
    ? [...optionsHost.querySelectorAll('button')]
    : [];

  buttons.forEach(button => {
    button.disabled = true;
  });

  if (clickedButton) {
    clickedButton.textContent += ' — submitting…';
  }

  setGameStatus('Saving your answer…');

  try {
    const result = await callEdgeFunction(
      SUBMIT_COMPETITION_ANSWER_URL,
      {
        attempt_id: activeGameAttempt.id,
        question_id: task.id,
        selected_answer_key: answerKey
      }
    );

    if (result.ok === false || result.error) {
      throw new Error(
        result.error || 'Your answer was not saved.'
      );
    }

    if (!activeGameCompletedTaskIds.includes(task.id)) {
      activeGameCompletedTaskIds.push(task.id);
    }

    // Never reveal correctness or scores to the customer.

    if (
      result.completed ||
      activeGameCompletedTaskIds.length === 10
    ) {
      setGameStatus(
        'All ten answers have been submitted. Verifying your entry…'
      );

      clearGameCountdown();

      if (activeGameCompetitionId) {
        const refreshed = await callEdgeFunction(
          START_COMPETITION_ATTEMPT_URL,
          {
            competition_id: activeGameCompetitionId
          }
        );

        if (
          refreshed.ok === false ||
          !refreshed.attempt ||
          refreshed.attempt.status !== 'submitted' ||
          !refreshed.entry
        ) {
          throw new Error(
            'Your answers were saved, but your completed attempt could not be loaded. Please reopen this competition.'
          );
        }

        activeGameAttempt = refreshed.attempt;

        activeGameEntryId =
          String(refreshed.entry.id);

        activeGameCompletedTaskIds =
          Array.isArray(refreshed.completed_task_ids)
            ? refreshed.completed_task_ids
            : activeGameCompletedTaskIds;

        if (activeGameMode === 'referral') {
          // Redeem the selected reward using the submitted
          // visual challenge attempt ID.
          await redeemActiveReferralReward();

          activeGameNeedsPayment = false;

          showGamePaymentPanel();

          setGameStatus(
            'Congratulations! Your referral reward has been successfully redeemed. Your competition entry is confirmed. Amount charged: R0.00.'
          );

        } else {
          activeGameNeedsPayment = true;

          showGamePaymentPanel();
        }

      } else {
        activeGameNeedsPayment = false;
        activeGameAttempt.status = 'submitted';

        showGamePaymentPanel();
      }

    } else {
      renderCurrentGameTask();
    }

  } catch (error) {
    console.error(
      'Could not submit or complete competition attempt:',
      error
    );

    if (
      activeGameMode === 'referral' &&
      activeGameCompletedTaskIds.length === 10
    ) {
      // Do not send a referral customer to PayFast.
      // Their answers remain saved, but redemption
      // has not been confirmed.
      setHidden('gameTaskCard', true);
      setHidden('gameCompletePanel', false);
      setHidden('gamePaymentPanel', true);

      setGameStatus(
        (error.message || 'Your referral reward could not be redeemed.') +
        ' Your answers have been saved. Please close and reopen the referral claim to try again while your challenge and reward are still valid.'
      );

    } else {
      setGameStatus(
        error.message ||
        'Your answer could not be saved. Please try again.'
      );

      buttons.forEach(button => {
        button.disabled = false;
      });
    }

  } finally {
    gameSubmitting = false;
  }
}


function startPaymentCountdown() {
  clearGameCountdown();

  const timerNodes = [
    gameElement('gamePaymentTimerText'),
    gameElement('bankCheckoutTimerText')
  ].filter(Boolean);

  const payButton =
    gameElement('gamePayButton');

  const bankTransferButton =
    gameElement('gameBankTransferButton');

  if (!activeGameAttempt?.payment_expires_at) {
    timerNodes.forEach((node) => {
      node.textContent =
        'Payment deadline could not be loaded. Please reopen the competition.';
    });

    if (payButton) payButton.disabled = true;
    if (bankTransferButton) bankTransferButton.disabled = true;

    return;
  }

  const deadline = new Date(
    activeGameAttempt.payment_expires_at
  ).getTime();

  if (!Number.isFinite(deadline)) {
    timerNodes.forEach((node) => {
      node.textContent = 'Payment deadline unavailable.';
    });

    if (payButton) payButton.disabled = true;
    if (bankTransferButton) bankTransferButton.disabled = true;

    return;
  }

  function updateCountdown() {
    const remaining = deadline - Date.now();

    if (remaining <= 0) {
      timerNodes.forEach((node) => {
        node.textContent =
          'Your payment window has expired.';
      });

      if (payButton) payButton.disabled = true;
      if (bankTransferButton) bankTransferButton.disabled = true;

      setText(
        'bankCheckoutStatus',
        'Checkout Expired. Your payment period has ended.'
      );

      setText(
        'gamePaymentMessage',
        'Checkout Expired. Your payment period has ended.'
      );

      clearGameCountdown();

      setGameStatus(
        'The payment period has expired. This attempt cannot be used as a competition entry.'
      );

      return;
    }

    const totalSeconds =
      Math.floor(remaining / 1000);

    const minutes =
      Math.floor(totalSeconds / 60);

    const seconds =
      totalSeconds % 60;

    const displayTime =
      `Time remaining to pay: ${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

    timerNodes.forEach((node) => {
      node.textContent = displayTime;
    });

    if (payButton) {
      payButton.disabled = gamePaymentBusy;
    }

    if (bankTransferButton) {
      bankTransferButton.disabled = gamePaymentBusy;
    }
  }

  updateCountdown();

  gameCountdownInterval = setInterval(
    updateCountdown,
    1000
  );
}

/* =========================================================
   FNB BANK TRANSFER CHECKOUT
   ========================================================= */

async function beginBankTransferPayment(policyAlreadyAccepted = false, isRestoredPendingCheckout = false) {
  if (gamePaymentBusy) return;

  const policyCheckbox =
    gameElement('checkoutPolicyAccepted');

  const policyMessage =
    gameElement('checkoutPolicyMessage');

  const bankButton =
    gameElement('gameBankTransferButton');

  const instructions =
    gameElement('bankTransferInstructions');

  if (!policyAlreadyAccepted && (!policyCheckbox || !policyCheckbox.checked)) {
    if (policyMessage) {
      policyMessage.textContent =
        'Please accept the Terms and Conditions and Refund Policy before continuing.';
    }

    policyCheckbox?.focus();
    return;
  }

  if (policyMessage) {
    policyMessage.textContent = '';
  }

  if (!activeGameEntryId || !activeGameAttempt?.id) {
    setGameStatus(
      'Your saved entry details are missing. Please reopen the competition.'
    );
    return;
  }

  if (!activeGameNeedsPayment) {
    setGameStatus(
      'This entry does not require another payment.'
    );
    return;
  }

  const deadline = new Date(
    activeGameAttempt.payment_expires_at || ''
  ).getTime();

  if (!Number.isFinite(deadline) || deadline <= Date.now()) {
    setGameStatus(
      'Your payment window has expired. Please start a new attempt.'
    );
    return;
  }

  gamePaymentBusy = true;

  if (bankButton) {
    bankButton.disabled = true;
    bankButton.textContent = 'Preparing bank transfer…';
  }

  setGameStatus('Preparing Checkout…');

  setText(
    'gamePaymentMessage',
    'Creating your secure payment reference…'
  );

  try {
    const result = await callEdgeFunction(
      CREATE_BANK_TRANSFER_ORDER_URL,
      {
        entry_id: activeGameEntryId,
        attempt_id: activeGameAttempt.id,
        policy_accepted: true
      }
    );

    if (
      !result.ok ||
      !result.order ||
      !result.bank ||
      !/^PP[A-Z0-9]{7}$/.test(
        result.order.payment_reference || ''
      )
    ) {
      throw new Error(
        'The bank transfer details could not be prepared. Please try again.'
      );
    }

    const order = result.order;
    const bank = result.bank;

    const amount = new Intl.NumberFormat('en-ZA', {
      style: 'currency',
      currency: 'ZAR'
    }).format(Number(order.amount_cents) / 100);

    if (!instructions) {
      throw new Error(
        'The bank transfer instructions panel could not be found.'
      );
    }

    instructions.innerHTML = `
      <h3>Checkout</h3>

      <p><strong>Competition:</strong>
        <span id="bankCompetitionName"></span>
      </p>

      <p><strong>Amount to pay:</strong>
        <span id="bankPaymentAmount"></span>
      </p>

      <p><strong>Payment Reference:</strong>
        <span id="bankPaymentReference"></span>
      </p>

      <p><strong>Bank:</strong>
        <span id="bankName"></span>
      </p>

      <p><strong>Account Holder:</strong>
        <span id="bankAccountHolder"></span>
      </p>

      <p><strong>Account Type:</strong>
        <span id="bankAccountType"></span>
      </p>

      <p><strong>Account Number:</strong>
        <span id="bankAccountNumber"></span>
      </p>

      <p><strong>Branch Code:</strong>
        <span id="bankBranchCode"></span>
      </p>

      <p><strong>SWIFT Code:</strong>
        <span id="bankSwiftCode"></span>
      </p>

      <p><strong>Payment Deadline:</strong>
        <span id="bankPaymentDeadline"></span>
      </p>

      <p>
        Please use the exact payment reference shown above
        when making your EFT.
      </p>

      <p>
        Your entry will only be confirmed after Pixel Pick
        verifies that the funds have been received.
      </p>
    `;

    instructions.querySelector('#bankCompetitionName').textContent =
      order.competition_name || '';

    instructions.querySelector('#bankPaymentAmount').textContent =
      amount;

    instructions.querySelector('#bankPaymentReference').textContent =
      order.payment_reference;

    instructions.querySelector('#bankName').textContent =
      bank.name || '';

    instructions.querySelector('#bankAccountHolder').textContent =
      bank.account_holder || '';

    instructions.querySelector('#bankAccountType').textContent =
      bank.account_type || '';

    instructions.querySelector('#bankAccountNumber').textContent =
      bank.account_number || '';

    instructions.querySelector('#bankBranchCode').textContent =
      bank.branch_code || '';

    instructions.querySelector('#bankSwiftCode').textContent =
      bank.swift_code || '';

    instructions.querySelector('#bankPaymentDeadline').textContent =
      new Date(order.expires_at).toLocaleString('en-ZA');

    instructions.classList.remove('hidden');

    const pendingWarning =
      gameElement('bankTransferPendingWarning');

    if (pendingWarning) {
      pendingWarning.classList.toggle(
        'hidden',
        !isRestoredPendingCheckout
      );
    }

    gameElement('bankTransferCheckoutPage')
      ?.classList.remove('hidden');

    if (bankButton) {
      bankButton.classList.add('hidden');
    }

    setText(
      'gamePaymentMessage',
      'Your bank transfer order has been created. Please make your payment using the details above.'
    );

    setGameStatus(
  'Awaiting Payment Confirmation. Your entry is not confirmed yet.'
);

setText(
  'bankCheckoutStatus',
  'Awaiting Payment Confirmation. Your entry is not confirmed yet.'
);

startBankTransferStatusChecks(order.id);
  } catch (error) {
    console.error(
      'Could not create Checkout order:',
      error
    );

    setGameStatus(
      error.message || 'Could not prepare Checkout.'
    );

    setText(
      'gamePaymentMessage',
      error.message || 'Please try again.'
    );

    if (bankButton) {
      bankButton.disabled = false;
      bankButton.textContent = 'Checkout';
    }

  } finally {
    gamePaymentBusy = false;
  }
}

/* =========================================================
   AUTOMATIC FNB PAYMENT STATUS CHECKING
   ========================================================= */

function stopBankTransferStatusChecks() {
  if (bankTransferStatusInterval !== null) {
    clearInterval(bankTransferStatusInterval);
    bankTransferStatusInterval = null;
  }
}


async function checkBankTransferStatus(orderId) {
  try {
    const result = await callEdgeFunction(
      CHECK_BANK_TRANSFER_STATUS_URL,
      { order_id: orderId }
    );

    if (!result.ok || !result.order) {
      throw new Error(
        result.error || 'Could not check payment status.'
      );
    }

    const order = result.order;

    // PAYMENT APPROVED
    if (order.status === 'paid') {
      stopBankTransferStatusChecks();

      if (order.late_approved === true) {
        setText(
          'bankCheckoutStatus',
          'Late Payment Approved! Your competition entry is confirmed.'
        );

        alert(
          'Late Payment Approved!\n\n' +
          'Your payment has been verified and your competition entry is now confirmed. Thank you!'
        );

      } else {
        setText(
          'bankCheckoutStatus',
          'Payment Confirmed! Your competition entry is now active.'
        );

        alert(
          'Payment Confirmed!\n\n' +
          'Your competition entry is now active. You can play your competition from your account.'
        );
      }

      gameElement('bankTransferCheckoutPage')
        ?.classList.add('hidden');

      closeCompetitionGame();

      window.location.hash = '#home';

      return;
    }

    // PAYMENT REJECTED
    if (
      order.status === 'failed' ||
      order.status === 'cancelled'
    ) {
      stopBankTransferStatusChecks();

      const reason = order.rejection_reason
        ? `\n\nReason: ${order.rejection_reason}`
        : '';

      const message =
        'Payment Not Confirmed.' + reason +
        '\n\nYour competition entry has not been activated. Please contact Pixel Pick support if you believe you have paid.';

      setText('gamePaymentMessage', message);
      setText('bankCheckoutStatus', message);

      alert(message);

      gameElement('bankTransferCheckoutPage')
        ?.classList.add('hidden');

      closeCompetitionGame();

      window.location.hash = '#home';

      return;
    }

    // CHECKOUT EXPIRED
    if (order.status === 'expired') {
      stopBankTransferStatusChecks();

      const message =
        'Checkout Expired.\n\nYour payment period has ended. Please return to the competitions page to start a new attempt.';

      setText('gamePaymentMessage', message);
      setText('bankCheckoutStatus', message);

      alert(message);

      gameElement('bankTransferCheckoutPage')
        ?.classList.add('hidden');

      closeCompetitionGame();

      window.location.hash = '#home';
    }

  } catch (error) {
    console.error(
      'Payment-status check failed:',
      error.message
    );
  }
}

function startBankTransferStatusChecks(orderId) {
  stopBankTransferStatusChecks();

  checkBankTransferStatus(orderId);

  bankTransferStatusInterval = setInterval(() => {
    checkBankTransferStatus(orderId);
  }, 5000);
}
/* =========================================================
   PAYFAST SANDBOX CHECKOUT
   ========================================================= */

async function beginGamePayment() {
  if (gamePaymentBusy) return;

  // Require policy acceptance before preparing PayFast checkout.
  const policyCheckbox = gameElement('checkoutPolicyAccepted');
  const policyMessage = gameElement('checkoutPolicyMessage');

  if (!policyCheckbox || !policyCheckbox.checked) {

    if (policyMessage) {
      policyMessage.textContent =
        'Please tick the box to confirm that you have read and accepted the Terms and Conditions and Refund Policy before continuing to payment.';
    }

    policyCheckbox?.focus();
    return;
  }

  if (policyMessage) {
    policyMessage.textContent = '';
  }

  if (!activeGameEntryId || !activeGameAttempt?.id) {
    setGameStatus(
      'Your saved entry details are missing. Please reopen the competition.'
    );
    return;
  }

  if (!activeGameNeedsPayment) {
    setGameStatus(
      'This entry does not require another payment.'
    );
    return;
  }

  const deadline = new Date(
    activeGameAttempt.payment_expires_at || ''
  ).getTime();

  if (
    !Number.isFinite(deadline) ||
    deadline <= Date.now()
  ) {
    setGameStatus(
      'Your payment window has expired. This attempt cannot be paid.'
    );

    return;
  }

  gamePaymentBusy = true;

  const payButton = gameElement('gamePayButton');

  if (payButton) {
    payButton.disabled = true;
    payButton.textContent =
      'Preparing secure checkout…';
  }

  setGameStatus(
    'Preparing your PayFast Sandbox checkout…'
  );

  setText(
    'gamePaymentMessage',
    'Connecting to PayFast Sandbox…'
  );

  try {
    
const orderResult = await callEdgeFunction(
  CREATE_PAYMENT_ORDER_URL,
  {
    entry_id: activeGameEntryId,
    attempt_id: activeGameAttempt.id,
    policy_accepted: true
  }
);

    if (
      !orderResult.ok ||
      !orderResult.checkout?.url ||
      !orderResult.checkout?.fields ||
      orderResult.sandbox !== true
    ) {
      throw new Error(
        'Sandbox checkout was not confirmed as ready. No payment was submitted.'
      );
    }

    const form = document.createElement('form');

    form.method = 'POST';
    form.action = orderResult.checkout.url;
    form.acceptCharset = 'UTF-8';
    form.style.display = 'none';

    Object.entries(orderResult.checkout.fields).forEach(
      ([name, value]) => {
        const input = document.createElement('input');

        input.type = 'hidden';
        input.name = name;
        input.value = String(value);

        form.appendChild(input);
      }
    );

    document.body.appendChild(form);

    setText(
      'gamePaymentMessage',
      'Redirecting to PayFast Sandbox…'
    );

    form.submit();

  } catch (error) {
    console.error(
      'Could not create PayFast checkout:',
      error
    );

    setGameStatus(
      `${error.message || 'Could not prepare checkout.'} Your payment has not been confirmed.`
    );

    setText(
      'gamePaymentMessage',
      error.message ||
      'Could not prepare checkout. Please try again.'
    );

    gamePaymentBusy = false;

    if (payButton) {
      payButton.disabled = false;
      payButton.textContent = 'Checkout';
    }
  }
}

gameElement('gamePayButton')
  ?.addEventListener('click', beginGamePayment);
gameElement('gameBankTransferButton')
  ?.addEventListener('click', () => beginBankTransferPayment());
gameElement('bankCheckoutBackButton')
  ?.addEventListener('click', () => {
    // Return the customer to the competitions page.
    // Keep the pending bank-transfer status checks running in the background.
    gameElement('bankTransferCheckoutPage')
      ?.classList.add('hidden');

    gameElement('competitionGame')
      ?.classList.add('hidden');

    clearGameCountdown();

    // Do not call closeCompetitionGame() here: that function stops
    // bank-transfer status checks and clears the active attempt state.
    // Use the page router directly instead of simulating a click on a
    // navigation link that may be hidden inside the menu.
    if (typeof window.pixelPickShowPage === 'function') {
      window.pixelPickShowPage('competitions');
    } else {
      // Defensive fallback if page navigation has not initialized.
      window.location.hash = '#competitions';
      document.querySelectorAll('main > [id]').forEach((page) => {
        page.classList.add('page-hidden');
      });
      document.getElementById('competitions')
        ?.classList.remove('page-hidden');
    }
  });

gameElement('gameCloseButton')
  ?.addEventListener('click', closeCompetitionGame);

/* =========================================================
   LEGACY X/Y SKILL CHALLENGE
   Kept for the existing referral reward process.
   It is not used for paid competition entries.
   ========================================================= */

function setChallengeBusy(busy) {
  challengeBusy = busy;

  const button = element('submitChallengeButton');

  if (button) button.disabled = busy;
   }

async function openChallenge(
  competitionId,
  competitionName = 'Competition'
) {
  selectedCompetitionId = competitionId;
  selectedCompetitionName =
    competitionName || 'Competition';

  activeChallengeId = null;

  const { data, error } =
    await supabaseClient.auth.getSession();

  if (error || !data.session) {
    openAccount();

    showAccountMessage(
      'Please sign in or register before starting a skill challenge.'
    );

    return;
  }

  setText(
    'challengeTitle',
    `Skill challenge: ${selectedCompetitionName}`
  );

  setChallengeMessage('Preparing your challenge…');

  if (element('x')) element('x').value = '';
  if (element('y')) element('y').value = '';

  modal?.classList.remove('hidden');

  const target = document.querySelector(
    '#board .target'
  );

  if (target) {
    target.style.left = '50%';
    target.style.top = '50%';
    target.style.transform =
      'translate(-50%, -50%)';
  }

  try {
    setChallengeBusy(true);

    const result = await callEdgeFunction(
      VERIFY_CHALLENGE_URL,
      {
        action: 'create',
        competition_id: selectedCompetitionId
      }
    );

    const challenge =
      result.challenge || result;

    if (
      !challenge.id ||
      !Number.isInteger(challenge.target_x) ||
      !Number.isInteger(challenge.target_y)
    ) {
      throw new Error(
        'The challenge service returned an invalid challenge.'
      );
    }

    activeChallengeId = challenge.id;

    if (target) {
      target.style.left =
        `${challenge.target_x}%`;

      target.style.top =
        `${challenge.target_y}%`;

      target.style.transform =
        'translate(-50%, -50%)';
    }

    setChallengeMessage(
      'This older X/Y challenge is not used for paid competition entries. Please use the ten-task visual game for paid competitions.'
    );

  } catch (error) {
    console.error(
      'Could not create challenge:',
      error
    );

    setText(
      'challengeTitle',
      'Could not start challenge'
    );

    setChallengeMessage(
      error.message || 'Please try again.'
    );

  } finally {
    setChallengeBusy(false);
  }
}

function closeChallenge() {
  modal?.classList.add('hidden');

  activeChallengeId = null;
  challengeBusy = false;
}

/*
 * The old X/Y payment flow is disabled.
 * Paid competitions must use the ten-task game first.
 */
async function submitEntry() {
  setChallengeMessage(
    'The old X/Y checkout is no longer used for paid competitions. Please close this window and start the visual competition game.'
  );
}

element('board')?.addEventListener(
  'click',
  (event) => {
    const board = event.currentTarget;
    const rect = board.getBoundingClientRect();

    if (!rect.width || !rect.height) return;

    const x = Math.max(
      0,
      Math.min(
        100,
        Math.round(
          ((event.clientX - rect.left) / rect.width) * 100
        )
      )
    );

    const y = Math.max(
      0,
      Math.min(
        100,
        Math.round(
          ((event.clientY - rect.top) / rect.height) * 100
        )
      )
    );

    if (element('x')) {
      element('x').value = x;
    }

    if (element('y')) {
      element('y').value = y;
    }
  }
);

/* =========================================================
   PAYMENT RETURN MESSAGE
   ========================================================= */

(function handlePaymentReturn() {
  const params =
    new URLSearchParams(window.location.search);

  const payment = params.get('payment');

  if (!payment) return;

  // PayFast has returned the customer to the website.
  // Only the verified PayFast ITN confirms a payment.
  localStorage.removeItem(CHECKOUT_STORAGE_KEY);

gamePaymentBusy = false;

// Restart the inactivity timer after returning from PayFast.
scheduleIdleLogout();

  if (payment === 'returned') {
    setText(
      'competitionMessage',
      'You returned from PayFast. Your payment is not confirmed until Pixel Pick verifies it.'
    );

  } else if (payment === 'cancelled') {
    setText(
      'competitionMessage',
      'Checkout was cancelled. Your entry is not confirmed. If your payment window is still open, you may continue checkout.'
    );
  }

  params.delete('payment');
  params.delete('order_id');

  const query = params.toString();

  const cleanUrl =
    window.location.pathname +
    (query ? `?${query}` : '') +
    window.location.hash;

  window.history.replaceState(
    {},
    document.title,
    cleanUrl
  );
})();

/* =========================================================
   CUSTOMER SUPPORT
   ========================================================= */

element('supportForm')?.addEventListener(
  'submit',
  async (event) => {
    event.preventDefault();

    const form = event.currentTarget;
    const button = element('supportSubmitButton');
    const status = element('supportMessageStatus');

    const topic =
      element('supportTopic')?.value.trim();

    const message =
      element('supportMessage')?.value.trim();

    if (status) status.textContent = '';

    try {
      if (button) button.disabled = true;

      const { data, error: authError } =
        await supabaseClient.auth.getUser();

      if (authError) throw authError;

      const user = data.user;

      if (!user || !user.email) {
        throw new Error(
          'Please sign in before submitting a support enquiry.'
        );
      }

      if (
        !topic ||
        !message ||
        message.length < 10
      ) {
        throw new Error(
          'Please select a topic and enter a message of at least 10 characters.'
        );
      }

      const { error } = await supabaseClient
        .from('support_requests')
        .insert({
          user_id: user.id,
          email: user.email,
          topic,
          message
        });

      if (error) throw error;

      if (status) {
        status.textContent =
          'Thank you! Your support enquiry has been received.';
      }

      form.reset();

    } catch (error) {
      console.error(
        'Support enquiry failed:',
        error
      );

      if (status) {
        status.textContent =
          error.message ||
          'Could not submit your enquiry. Please try again.';
      }

    } finally {
      if (button) button.disabled = false;
    }
  }
);

/* =========================================================
   START THE WEBSITE
   ========================================================= */

setupPageNavigation();
setupMenu();
setupInactivityLogout();
setupForgotPassword();
setupPasswordRecovery();


supabaseClient.auth.onAuthStateChange(
  (event, session) => {
    updateAccountInterface(session);
     
    const recoveryLink =
      new URLSearchParams(window.location.search)
        .get('reset-password') === 'true';

    if (
      event === 'PASSWORD_RECOVERY' ||
      (recoveryLink && session?.user)
    ) {
      showPasswordRecoveryScreen();
      return;
    }
     // Show a message after successful email verification.
const emailVerificationReturn =
  new URLSearchParams(window.location.search)
    .get('email-verified') === 'true';

if (
  emailVerificationReturn &&
  session?.user?.email_confirmed_at
) {
  const currentUrl = new URL(window.location.href);

  // Remove the verification marker so the message
  // does not appear again on a later visit.
  currentUrl.searchParams.delete('email-verified');

  window.history.replaceState(
    {},
    document.title,
    currentUrl.pathname +
      currentUrl.search +
      currentUrl.hash
  );

  alert(
  'Email address verified successfully!\n\n' +
  'Your email address has been confirmed and your ' +
  'account is ready. You are now signed in. ' +
  'Enjoy participating in our competitions!'
);
}

    if (session?.user) {
  queueMicrotask(async () => {
    const accountPaused = await checkMyAccountStatus();

    if (accountPaused) {
      return;
    }

    startIdleLogout(event);

    loadMyHistory();
    loadMyReferralDashboard(session.user);
  });

} else {
      stopIdleLogout();

      const history = element('entryHistory');

      if (history) {
        history.replaceChildren(
          makeParagraph('Sign in to view your history.')
        );
      }

      clearReferralDashboard();
    }
  }
);

loadCompetitions();
refreshAccount();


/* =========================================================
   REFERRAL LINK — COPY AND SHARE BUTTONS
   ========================================================= */

async function copyReferralLink() {
  const linkInput = element('referralLink');
  const referralUrl = linkInput?.value.trim();

  if (!referralUrl) {
    setReferralMessage(
      'Your referral link is not available. Please sign in and try again.'
    );
    return false;
  }

  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(referralUrl);

    } else {
      const temporaryInput = document.createElement('textarea');

      temporaryInput.value = referralUrl;
      temporaryInput.style.position = 'fixed';
      temporaryInput.style.opacity = '0';

      document.body.appendChild(temporaryInput);

      temporaryInput.focus();
      temporaryInput.select();

      const copied = document.execCommand('copy');

      temporaryInput.remove();

      if (!copied) {
        throw new Error('Clipboard copy was unsuccessful.');
      }
    }

    setReferralMessage(
      'Your referral link has been copied successfully!'
    );

    return true;

  } catch (error) {
    console.error('Could not copy referral link:', error);

    setReferralMessage(
      'We could not copy your referral link. Please select and copy it manually.'
    );

    return false;
  }
}


async function shareReferralLink() {
  const linkInput = element('referralLink');
  const referralUrl = linkInput?.value.trim();

  if (!referralUrl) {
    setReferralMessage(
      'Your referral link is not available. Please sign in and try again.'
    );
    return;
  }

  const shareData = {
    title: 'Join me on Pixel Pick!',
    text: 'Join Pixel Pick and take part in exciting skill competitions. Use my referral link:',
    url: referralUrl
  };

  if (navigator.share) {
    try {
      await navigator.share(shareData);

      setReferralMessage(
        'Your referral link has been shared successfully!'
      );

      return;

    } catch (error) {
      if (error.name === 'AbortError') {
        return;
      }

      console.error('Native sharing failed:', error);
    }
  }

  // Browsers without native sharing will copy the link instead.
  const copied = await copyReferralLink();

  if (copied) {
    setReferralMessage(
      'Sharing is not supported by this browser. Your referral link has been copied so you can share it manually.'
    );
  }
}


// Connect the buttons to their actions.
element('copyReferralLinkButton')
  ?.addEventListener('click', copyReferralLink);

element('shareReferralLinkButton')
  ?.addEventListener('click', shareReferralLink);

/* =========================================================
   ACCOUNT BUTTONS
   ========================================================= */

element('accountHeaderButton')
  ?.addEventListener('click', () => {
    closeNavigationMenu();
    openAccount();
  });

element('historySignInButton')
  ?.addEventListener('click', openAccount);

element('headerSignOutButton')
  ?.addEventListener('click', signOutAccount);

element('accountSectionSignOutButton')
  ?.addEventListener('click', signOutAccount);

element('signOutButton')
  ?.addEventListener('click', signOutAccount);

element('closeAccountButton')
  ?.addEventListener('click', closeAccount);

/* =========================================================
   END OF PIXEL PICK CUSTOMER SCRIPT
   ========================================================= */


/* =========================================================
   RESTORED PAGE NAVIGATION
   ========================================================= */

function setupPageNavigation() {
  const homePage = element('homePage');
  const competitions = element('competitions');
  const main = document.querySelector('main');

  if (!homePage || !competitions || !main) {
    console.error(
      'Page navigation could not start: a required page container is missing.'
    );
    return;
  }

  if (competitions.parentElement !== main) {
    homePage.insertAdjacentElement('afterend', competitions);
  }

    const pages = [
    'entries',
    'referral',
    'accountArea',
    'howToPlay',
    'support',
    'winners'
  ];

  const validPages = [
    'home',
    'competitions',
    ...pages
  ];

  function showPage(page, updateAddress = true) {
    if (!validPages.includes(page)) {
      page = 'home';
    }

    // Hide every page first.
    homePage.classList.add('page-hidden');
    competitions.classList.add('page-hidden');

    pages.forEach((id) => {
      element(id)?.classList.add('page-hidden');
    });

       // Show only the selected page.
    if (page === 'home') {
      homePage.classList.remove('page-hidden');

    } else if (page === 'competitions') {
      competitions.classList.remove('page-hidden');

    } else {
      element(page)?.classList.remove('page-hidden');
    }

    // Refresh competitions whenever Refer a Friend is opened.
    if (page === 'referral') {
      loadCompetitions();
    }
     
     // Load published winners whenever the Winners page is opened.
     if (page === 'winners') {
        loadPublicWinners();
     }
     
    // Update the browser address.
    if (updateAddress) {
      const newHash = `#${page}`;

      if (window.location.hash !== newHash) {
        window.history.pushState(
          { page },
          '',
          newHash
        );
      }
    }

    window.scrollTo({
      top: 0,
      behavior: 'smooth'
    });
  }

  // Expose the same router for navigation actions outside this function,
  // including the bank-transfer checkout return button.
  window.pixelPickShowPage = showPage;

  // Navigation menu links.
  document.querySelectorAll('a[data-page]').forEach((link) => {
    link.addEventListener('click', (event) => {
      event.preventDefault();

      showPage(link.dataset.page);
      closeNavigationMenu();
    });
  });

  // Links that return to Home.
  document.querySelectorAll('a[href="#home"]').forEach((link) => {
    link.addEventListener('click', (event) => {
      event.preventDefault();

      showPage('home');
      closeNavigationMenu();
    });
  });

  // Browser Back and Forward buttons.
  window.addEventListener('popstate', () => {
    const page =
      window.location.hash.replace('#', '') || 'home';

    showPage(page, false);
  });

  // Display the page requested by the current URL.
  const initialPage =
    window.location.hash.replace('#', '') || 'home';

  showPage(initialPage, false);
}


/* =========================================================
   RESTORED ACCOUNT INTERFACE
   ========================================================= */

function updateAccountInterface(session) {
  const signedIn = Boolean(session?.user);
  const email = session?.user?.email || '';

  setHidden('accountHeaderButton', signedIn);
  setHidden('headerSignOutButton', !signedIn);

  setHidden('accountSectionButton', false);
  setHidden('accountSectionSignOutButton', !signedIn);

  setText(
    'accountSectionButton',
    signedIn ? 'Account settings' : 'Sign in / Register'
  );

  setText('accountHeaderButton', 'Sign in / Register');
  setText('headerSignOutButton', 'Sign out');
  setText('accountSectionSignOutButton', 'Sign out');
  setText('signOutButton', 'Sign out');

  setHidden('signOutButton', !signedIn);
  setHidden('accountModeButton', signedIn);

  setHidden(
    'forgotPasswordButton',
    signedIn || accountMode !== 'signin'
  );

  const submit = document.querySelector(
    '#accountForm button[type="submit"]'
  );

  const emailInput = element('accountEmail');
  const passwordInput = element('accountPassword');

  if (submit) submit.disabled = signedIn;
  if (emailInput) emailInput.disabled = signedIn;
  if (passwordInput) passwordInput.disabled = signedIn;

  updateRegistrationFields(signedIn);

  setText(
    'accountStatus',
    signedIn
      ? `Signed in as ${email}.`
      : 'You are currently signed out.'
  );

  setText(
    'entryText',
    signedIn
      ? 'Your challenge and entry history will appear below.'
      : 'Sign in to view your challenge and entry history.'
  );

  setHidden('historySignInButton', signedIn);
  setHidden('clearHistoryButton', !signedIn);

  if (!signedIn && submit) {
    submit.textContent =
      accountMode === 'signup' ? 'Register' : 'Sign in';
  }

  renderPersonalDetails(session?.user || null);
}

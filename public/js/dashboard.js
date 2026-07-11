import { initializeFirebaseApp, securityUtils } from "./firebase-config.js";
import {
  getAuth,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.4/firebase-auth.js";
import {
  addDoc,
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  Timestamp
} from "https://www.gstatic.com/firebasejs/10.12.4/firebase-firestore.js";

let auth = null;
let db = null;
let authorizationRedirectPending = false;

const ADMIN_ROLES = new Set(["admin", "superadmin"]);
const NON_STUDENT_ROLES = new Set([
  "admin",
  "administrator",
  "superadmin",
  "super_admin",
  "staff",
  "moderator",
  "teacher",
  "instructor"
]);
const REMOVED_USER_STATUSES = new Set(["deleted", "removed", "archived"]);

const $ = (id) => document.getElementById(id);
const DAY_LABELS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const TIME_BLOCKS = ["Morning", "Afternoon", "Evening", "Night"];
const DEFAULT_COLLEGES = [
  "Kolej Pendeta Za'ba",
  "Kolej Keris Mas",
  "Kolej Tun Hussein Onn",
  "Kolej Aminuddin Baki",
  "Kolej Burhanuddin Helmi"
];
const REPORT_DEFINITIONS = {
  "monthly-fitness": {
    title: "Monthly Student Fitness Summary",
    fileSlug: "monthly-student-fitness-summary"
  },
  "college-participation": {
    title: "College Participation Report",
    fileSlug: "college-participation-report"
  },
  "challenge-performance": {
    title: "Challenge Performance Report",
    fileSlug: "challenge-performance-report"
  },
  "activity-data-quality": {
    title: "Activity Data Quality Report",
    fileSlug: "activity-data-quality-report"
  }
};

const state = {
  currentView: "dashboard",
  admin: null,
  charts: {},
  raw: {
    users: [],
    sessions: [],
    challenges: [],
    challengeProgress: [],
    participants: []
  },
  derived: {
    students: [],
    activities: [],
    challenges: [],
    colleges: [],
    activityTypes: [],
    monthKeys: []
  },
  meta: {
    currentMonthKey: getMonthKey(new Date()),
    activityMonthKey: "",
    sessionDistanceScale: 1,
    userDistanceScale: 1,
    warnings: [],
    excludedUsers: [],
    lastSyncAt: null
  },
  filters: {
    dashboard: { startDate: "", endDate: "", monthKey: "", college: "all", activityType: "all" },
    students: { search: "", college: "all", status: "all" },
    activities: { range: "30", college: "all", activityType: "all", quality: "all" },
    reports: {
      reportType: "monthly-fitness",
      periodMode: "month",
      monthKey: "",
      startDate: "",
      endDate: "",
      college: "all",
      activityType: "all",
      format: "pdf"
    }
  }
};

document.addEventListener("DOMContentLoaded", () => {
  bindStaticUi();
  initializeFirebase();
});

function bindStaticUi() {
  bindNavigation();
  bindHeader();
  bindDashboardFilters();
  bindStudentFilters();
  bindActivityFilters();
  bindChallengeForm();
  bindReportActions();
  bindDrawer();
  bindDocumentActions();
}

function bindNavigation() {
  document.querySelectorAll(".nav-btn").forEach((button) => {
    button.addEventListener("click", () => switchView(button.dataset.view));
  });

  $("brandHomeBtn")?.addEventListener("click", () => switchView("dashboard"));
  $("sidebarToggleBtn")?.addEventListener("click", () => {
    document.body.classList.toggle("sidebar-open");
  });
  $("sidebarBackdrop")?.addEventListener("click", closeSidebar);
  window.addEventListener("resize", () => {
    if (window.innerWidth > 1120) closeSidebar();
  });
}

function bindHeader() {
  $("globalRefreshBtn")?.addEventListener("click", () => loadDashboardData());
  $("profileLogoutBtn")?.addEventListener("click", handleLogout);
  $("profileMenuBtn")?.addEventListener("click", (event) => {
    event.stopPropagation();
    const menu = $("profileMenu");
    const expanded = menu?.classList.contains("hidden");
    menu?.classList.toggle("hidden", !expanded);
    $("profileMenuBtn")?.setAttribute("aria-expanded", String(Boolean(expanded)));
  });
  document.addEventListener("click", () => {
    $("profileMenu")?.classList.add("hidden");
    $("profileMenuBtn")?.setAttribute("aria-expanded", "false");
  });
}

function bindDashboardFilters() {
  [
    ["dashboardStartDate", "startDate"],
    ["dashboardEndDate", "endDate"],
    ["dashboardMonthFilter", "monthKey"],
    ["dashboardCollegeFilter", "college"],
    ["dashboardActivityTypeFilter", "activityType"]
  ].forEach(([id, key]) => {
    $(id)?.addEventListener("change", (event) => {
      state.filters.dashboard[key] = event.target.value;
      if (key === "monthKey") {
        state.filters.dashboard.startDate = "";
        state.filters.dashboard.endDate = "";
        if ($("dashboardStartDate")) $("dashboardStartDate").value = "";
        if ($("dashboardEndDate")) $("dashboardEndDate").value = "";
      }
      renderDashboard();
    });
  });

}

function bindStudentFilters() {
  $("studentsSearch")?.addEventListener("input", (event) => {
    state.filters.students.search = event.target.value.trim().toLowerCase();
    renderStudents();
  });
  $("studentsCollegeFilter")?.addEventListener("change", (event) => {
    state.filters.students.college = event.target.value;
    renderStudents();
  });
  $("studentsStatusFilter")?.addEventListener("change", (event) => {
    state.filters.students.status = event.target.value;
    renderStudents();
  });
}

function bindActivityFilters() {
  [
    ["activitiesRangeFilter", "range"],
    ["activitiesCollegeFilter", "college"],
    ["activitiesTypeFilter", "activityType"],
    ["activitiesQualityFilter", "quality"]
  ].forEach(([id, key]) => {
    $(id)?.addEventListener("change", (event) => {
      state.filters.activities[key] = event.target.value;
      renderActivities();
    });
  });

}

function bindChallengeForm() {
  $("createChallengeForm")?.addEventListener("submit", createChallengeFromForm);
}

function bindReportActions() {
  [
    ["reportTypeFilter", "reportType"],
    ["reportPeriodMode", "periodMode"],
    ["reportMonthFilter", "monthKey"],
    ["reportStartDate", "startDate"],
    ["reportEndDate", "endDate"],
    ["reportCollegeFilter", "college"],
    ["reportActivityTypeFilter", "activityType"],
    ["reportFormatFilter", "format"]
  ].forEach(([id, key]) => {
    $(id)?.addEventListener("change", (event) => {
      state.filters.reports[key] = event.target.value;
      if (key === "periodMode") updateReportPeriodFields();
      if (key === "format") updateReportFormatHint();
      setText("reportConfigMessage", "");
      renderReportPreview();
    });
  });

  $("reportConfigForm")?.addEventListener("submit", handleReportExport);
}

function bindDrawer() {
  $("drawerCloseBtn")?.addEventListener("click", closeStudentDrawer);
  $("drawerBackdrop")?.addEventListener("click", closeStudentDrawer);
}

function bindDocumentActions() {
  document.addEventListener("click", (event) => {
    const openButton = event.target.closest("[data-open-student]");
    if (openButton) {
      openStudentDrawer(openButton.dataset.openStudent);
      return;
    }

  });
}

function switchView(viewName) {
  if (!viewName) return;
  state.currentView = viewName;
  document.querySelectorAll(".view").forEach((view) => view.classList.remove("show"));
  $(`view-${viewName}`)?.classList.add("show");
  document.querySelectorAll(".nav-btn").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === viewName);
  });
  setText("topbarTitle", titleCase(viewName));
  closeSidebar();
  renderCurrentView();
}

function renderCurrentView() {
  const renderers = {
    dashboard: renderDashboard,
    students: renderStudents,
    activities: renderActivities,
    challenges: renderChallenges,
    reports: () => {
      syncReportConfigurationUi();
      renderReportPreview();
    },
    settings: renderSettings
  };
  renderers[state.currentView]?.();
}

function closeSidebar() {
  document.body.classList.remove("sidebar-open");
}

async function initializeFirebase() {
  try {
    setSystemStatus("syncing", "Initializing Firebase session");
    if (!securityUtils.validateSecurity()) {
      throw new Error("Security validation failed.");
    }

    const app = await initializeFirebaseApp();
    auth = getAuth(app);
    db = getFirestore(app);
    onAuthStateChanged(auth, handleAuthStateChange);
  } catch (error) {
    showStartupError(error.message);
  }
}

async function handleAuthStateChange(user) {
  if (!user) {
    if (authorizationRedirectPending) return;
    window.location.replace("login.html");
    return;
  }

  try {
    const admin = await getAdminProfile(user);
    state.admin = admin;

    const displayName = admin.name || user.displayName || admin.email || user.email || "Admin";
    const email = admin.email || user.email || "Not provided";
    setText("adminIdentity", displayName);
    setText("settingsAdminName", displayName);
    setText("settingsAdminEmail", email);
    setText("settingsAdminRole", titleCase(admin.role));
    setText("profileAvatar", getInitials(displayName));

    await loadDashboardData();
  } catch (error) {
    if (error instanceof AdminAccessError) {
      await redirectUnauthorizedAdmin(error.code);
      return;
    }
    console.error("Dashboard load failed:", error);
    showStartupError(error.message);
  }
}

class AdminAccessError extends Error {
  constructor(code) {
    super(code);
    this.name = "AdminAccessError";
    this.code = code;
  }
}

async function getAdminProfile(user) {
  if (!db || !user?.uid) throw new AdminAccessError("verification-failed");

  let snapshot;
  try {
    snapshot = await getDoc(doc(db, "admins", user.uid));
  } catch (error) {
    console.error("Admin authorization check failed:", error);
    throw new AdminAccessError("verification-failed");
  }

  if (!snapshot.exists()) throw new AdminAccessError("not-admin");

  const profile = snapshot.data();
  if (profile.active !== true) throw new AdminAccessError("deactivated");
  if (!ADMIN_ROLES.has(profile.role)) throw new AdminAccessError("invalid-role");

  return { id: snapshot.id, ...profile };
}

async function redirectUnauthorizedAdmin(code) {
  authorizationRedirectPending = true;
  if (auth?.currentUser) {
    await signOut(auth).catch((error) => console.error("Failed to clear unauthorized session:", error));
  }
  window.location.replace(`login.html?error=${encodeURIComponent(code)}`);
}

async function loadDashboardData() {
  if (!db) return;
  setSystemStatus("syncing", "Loading users, activities, and challenges");

  const [
    users,
    challenges,
    sessionsResult,
    progressResult,
    participantsResult
  ] = await Promise.all([
    fetchCollection("users"),
    fetchCollection("challenges"),
    fetchMergedSources("sessions", [
      { kind: "collection", path: "run_sessions" },
      { kind: "collection", path: "sessions" },
      { kind: "group", path: "sessions" }
    ]),
    fetchMergedSources("challenge progress", [
      { kind: "collection", path: "challenge_progress" },
      { kind: "group", path: "challenge_progress" }
    ]),
    fetchMergedSources("participants", [
      { kind: "collection", path: "participants" },
      { kind: "group", path: "participants" }
    ])
  ]);

  state.raw.users = users;
  state.raw.challenges = challenges;
  state.raw.sessions = sessionsResult.rows.map(normalizeSessionRow);
  state.raw.challengeProgress = progressResult.rows.map(normalizeChallengeProgressRow);
  state.raw.participants = participantsResult.rows.map(normalizeParticipantRow);
  state.meta.sessionDistanceScale = detectDistanceScale(state.raw.sessions.map((row) => numberOr(row.distance || row.distanceKm || row.totalDistanceKm)));
  state.meta.userDistanceScale = detectDistanceScale(state.raw.users.map((row) => numberOr(row.totalDistance)), 400);
  state.meta.warnings = [...sessionsResult.warnings, ...progressResult.warnings, ...participantsResult.warnings];
  state.meta.lastSyncAt = new Date();

  deriveDataState();
  populateDynamicFilters();
  document.body.classList.remove("auth-pending");
  setSystemStatus("online", `Last sync ${formatDateTime(state.meta.lastSyncAt)}`);
  switchView(state.currentView);
}

function deriveDataState() {
  const { students: rawStudentUsers, excluded } = partitionStudentUsers(state.raw.users);
  state.meta.excludedUsers = excluded;
  const userLookup = new Map(rawStudentUsers.map((user) => [user.id, user]));

  const activities = state.raw.sessions
    .map((session) => {
      const activityDate = toDate(
        session.timestamp ||
        session.createdAt ||
        session.startTime ||
        session.startedAt ||
        session.endTime ||
        session.endedAt ||
        session.date ||
        session.sessionDate
      );
      const distanceKm = normalizeDistance(numberOr(session.distance || session.distanceKm || session.totalDistanceKm), state.meta.sessionDistanceScale);
      const durationSec = resolveSessionDurationSeconds(session);
      const paceMinKm = normalizePace(session, distanceKm, durationSec);
      const user = userLookup.get(session.userId) || {};
      const activityType = normalizeActivityType(session.activityType || session.type || session.sport || "Run");
      const normalized = {
        ...session,
        activityDate,
        activityType,
        distanceKm,
        durationSec,
        paceMinKm,
        calories: numberOr(session.calories || session.caloriesBurned || session.totalCalories),
        userName: session.userName || user.name || user.displayName || "Unknown student",
        collegeName: normalizeCollegeLabel(session.college || session.collegeName || user.college || user.collegeName || "Unknown"),
        monthKey: session.monthKey || getMonthKey(activityDate),
        weekKey: session.weekKey || getWeekKey(activityDate),
        gpsStatus: resolveGpsStatus(session)
      };
      return normalized;
    })
    .filter((activity) => activity.activityDate instanceof Date && !Number.isNaN(activity.activityDate.getTime()))
    .sort((left, right) => right.activityDate - left.activityDate);

  const sessionsByUser = groupBy(activities, "userId");
  const progressByUser = groupBy(state.raw.challengeProgress, "userId");
  const progressByChallenge = groupBy(state.raw.challengeProgress, "challengeId");
  const participantsByChallenge = groupBy(state.raw.participants, "challengeId");
  const latestMonth = activities[0]?.monthKey || state.meta.currentMonthKey;
  state.meta.activityMonthKey = latestMonth;

  if (!state.filters.dashboard.monthKey || !activities.some((activity) => activity.monthKey === state.filters.dashboard.monthKey)) {
    state.filters.dashboard.monthKey = latestMonth;
  }
  if (!state.filters.reports.monthKey) {
    state.filters.reports.monthKey = latestMonth;
  }

  const students = rawStudentUsers.map((user) => {
    const userSessions = sessionsByUser.get(user.id) || [];
    const userProgress = progressByUser.get(user.id) || [];
    const createdAt = toDate(user.createdAt);
    const lastActiveAt = toDate(user.lastActiveAt) || userSessions[0]?.activityDate || createdAt || null;
    const explicitStatus = normalizeStatus(user.status || user.accountStatus || user.userStatus);
    const totalDistanceRaw = numberOrNull(user.totalDistance);
    const totalDistanceKm = Number.isFinite(totalDistanceRaw)
      ? normalizeDistance(totalDistanceRaw, state.meta.userDistanceScale)
      : userSessions.reduce((sum, session) => sum + session.distanceKm, 0);
    const monthActivities = userSessions.filter((session) => session.monthKey === state.filters.dashboard.monthKey).length;
    const status = explicitStatus === "deactivated" || explicitStatus === "disabled"
      ? "deactivated"
      : isRecentlyActive(lastActiveAt, 30)
        ? "active"
        : "inactive";

    return {
      ...user,
      name: user.name || user.displayName || user.fullName || "Unknown student",
      matricId: user.matricId || user.matricNo || user.studentId || user.ukmId || user.id,
      email: user.email || "",
      createdAt,
      lastActiveAt,
      totalDistanceKm,
      totalSessions: integerOr(user.totalSessions, userSessions.length),
      collegeName: resolveCollegeName(user, userSessions),
      status,
      sessions: userSessions,
      monthActivities,
      challengeProgress: userProgress,
      joinedChallenges: [...new Set(userProgress.map((entry) => entry.challengeId).filter(Boolean))]
    };
  }).sort((left, right) => (right.lastActiveAt || 0) - (left.lastActiveAt || 0));

  const activitiesByChallengeWindow = (challenge, participantIds) => activities.filter((activity) => {
    if (!participantIds.has(activity.userId)) return false;
    if (challenge.startDateObj && activity.activityDate < challenge.startDateObj) return false;
    if (challenge.endDateObj && activity.activityDate > challenge.endDateObj) return false;
    return true;
  });

  const challenges = state.raw.challenges.map((challenge) => {
    const startDateObj = toDate(challenge.startDate);
    const endDateObj = toDate(challenge.endDate);
    const progressRows = progressByChallenge.get(challenge.id) || [];
    const participantRows = participantsByChallenge.get(challenge.id) || [];
    const participantIds = new Set([...progressRows, ...participantRows].map((row) => row.userId).filter(Boolean));
    const completedIds = new Set([
      ...progressRows.filter(isCompletedProgress).map((row) => row.userId),
      ...participantRows.filter(isCompletedProgress).map((row) => row.userId)
    ].filter(Boolean));
    const challengeShell = { ...challenge, startDateObj, endDateObj };
    const challengeActivities = activitiesByChallengeWindow(challengeShell, participantIds);
    const activeParticipantIds = new Set(challengeActivities.map((activity) => activity.userId).filter(Boolean));
    const totalDistanceGenerated = challengeActivities.reduce((sum, activity) => sum + activity.distanceKm, 0);
    const participantCount = participantIds.size;
    const completionCount = completedIds.size;
    const completionRate = participantCount ? (completionCount / participantCount) * 100 : 0;

    return {
      ...challenge,
      startDateObj,
      endDateObj,
      targetDistanceKm: numberOr(challenge.targetDistanceKm || challenge.targetDistance || challenge.distanceTarget),
      participantCount,
      activeParticipantCount: activeParticipantIds.size,
      completionCount,
      completionRate,
      totalDistanceGenerated,
      status: deriveChallengeStatus(challenge),
      healthStatus: challengePerformanceStatus(completionRate, participantCount)
    };
  }).sort((left, right) => (right.startDateObj || 0) - (left.startDateObj || 0));

  const monthKeys = [...new Set(activities.map((activity) => activity.monthKey).filter((key) => key && key !== "Unknown"))].sort();
  const collegeSet = new Set([...DEFAULT_COLLEGES, ...students.map((student) => student.collegeName).filter(Boolean)]);
  const typeSet = new Set(activities.map((activity) => activity.activityType).filter(Boolean));

  state.derived.students = students;
  state.derived.activities = activities;
  state.derived.challenges = challenges;
  state.derived.colleges = [...collegeSet].filter((college) => college && college !== "Unknown").sort();
  state.derived.activityTypes = [...typeSet].sort();
  state.derived.monthKeys = monthKeys.length ? monthKeys : [state.meta.currentMonthKey];
}

function isStudentUser(user) {
  return !getNonStudentProfileReason(user);
}

function partitionStudentUsers(users) {
  const partitioned = users.reduce((result, user) => {
    const reason = getNonStudentProfileReason(user);
    if (reason) result.excluded.push({ id: user.id, email: user.email || "", reason });
    else result.students.push(user);
    return result;
  }, { students: [], excluded: [] });
  return dedupeStudentUsersByEmail(partitioned);
}

function dedupeStudentUsersByEmail(partitioned) {
  const byEmail = new Map();
  const studentsWithoutEmail = [];

  partitioned.students.forEach((user) => {
    const email = normalizeEmail(user.email || user.emailAddress);
    if (!email) {
      studentsWithoutEmail.push(user);
      return;
    }

    const existing = byEmail.get(email);
    if (!existing) {
      byEmail.set(email, user);
      return;
    }

    const preferred = choosePreferredUserProfile(existing, user);
    const duplicate = preferred === existing ? user : existing;
    byEmail.set(email, preferred);
    partitioned.excluded.push({ id: duplicate.id, email, reason: "duplicate email profile" });
  });

  return {
    students: [...byEmail.values(), ...studentsWithoutEmail],
    excluded: partitioned.excluded
  };
}

function choosePreferredUserProfile(left, right) {
  const leftScore = profileCompletenessScore(left);
  const rightScore = profileCompletenessScore(right);
  if (rightScore !== leftScore) return rightScore > leftScore ? right : left;
  return (toDate(right.updatedAt || right.lastActiveAt || right.createdAt) || 0) > (toDate(left.updatedAt || left.lastActiveAt || left.createdAt) || 0)
    ? right
    : left;
}

function profileCompletenessScore(user) {
  const totalSessions = integerOr(user.totalSessions, 0);
  const totalDistance = numberOr(user.totalDistance);
  return [
    user.name || user.displayName || user.fullName,
    normalizeCollegeLabel(user.college || user.collegeName || user.faculty || user.school),
    totalSessions > 0,
    totalDistance > 0,
    user.lastActiveAt,
    user.createdAt
  ].filter(Boolean).length;
}

function getNonStudentProfileReason(user) {
  if (!user) return "empty profile";

  const currentAdminId = auth?.currentUser?.uid || state.admin?.id || "";
  if (currentAdminId && user.id === currentAdminId) return "signed-in admin profile";

  const email = normalizeEmail(user.email || user.emailAddress);
  const currentAdminEmail = normalizeEmail(state.admin?.email || auth?.currentUser?.email);
  if (email && currentAdminEmail && email === currentAdminEmail) return "signed-in admin email";

  if (Boolean(user.deleted || user.isDeleted || user.archived || user.isArchived || user.removed)) {
    return "removed user profile";
  }

  const status = normalizeStatus(user.status || user.accountStatus || user.userStatus || user.lifecycleStatus);
  if (REMOVED_USER_STATUSES.has(status)) return "removed user status";

  const role = normalizeRole(user.role || user.userRole || user.accountRole || user.type || user.accountType || user.userType || user.kind);
  if (NON_STUDENT_ROLES.has(role)) return `${role.replace(/_/g, " ")} profile`;

  if (Boolean(user.isAdmin || user.admin)) return "admin profile flag";
  if (Boolean(user.isStaff || user.staff)) return "staff profile flag";
  if (looksLikeAdminEmail(email)) return "admin email profile";

  return "";
}

function normalizeRole(value) {
  return String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function looksLikeAdminEmail(email) {
  const localPart = normalizeEmail(email).split("@")[0] || "";
  return ["admin", "administrator", "superadmin", "super_admin"].includes(localPart)
    || localPart.startsWith("admin.")
    || localPart.startsWith("admin_")
    || localPart.startsWith("admin-");
}

function populateDynamicFilters() {
  const monthOptions = state.derived.monthKeys.map((monthKey) => [monthKey, formatMonthLabel(monthKey)]);
  const collegeOptions = [["all", "All colleges"], ...state.derived.colleges.map((college) => [college, college])];
  const typeOptions = [["all", "All activity types"], ...state.derived.activityTypes.map((type) => [type, type])];

  populateSelect($("dashboardMonthFilter"), monthOptions, state.filters.dashboard.monthKey);
  populateSelect($("reportMonthFilter"), monthOptions, state.filters.reports.monthKey);
  populateSelect($("dashboardCollegeFilter"), collegeOptions, state.filters.dashboard.college);
  populateSelect($("studentsCollegeFilter"), collegeOptions, state.filters.students.college);
  populateSelect($("activitiesCollegeFilter"), collegeOptions, state.filters.activities.college);
  populateSelect($("reportCollegeFilter"), collegeOptions, state.filters.reports.college);
  populateSelect($("dashboardActivityTypeFilter"), typeOptions, state.filters.dashboard.activityType);
  populateSelect($("activitiesTypeFilter"), typeOptions, state.filters.activities.activityType);
  populateSelect($("reportActivityTypeFilter"), typeOptions, state.filters.reports.activityType);
}

function buildDashboardModel(options = {}) {
  const monthKey = options.monthKey || state.filters.dashboard.monthKey || state.meta.activityMonthKey || state.meta.currentMonthKey;
  const filters = {
    ...state.filters.dashboard,
    monthKey,
    startDate: options.startDate ?? state.filters.dashboard.startDate,
    endDate: options.endDate ?? state.filters.dashboard.endDate,
    college: options.college ?? state.filters.dashboard.college,
    activityType: options.activityType ?? state.filters.dashboard.activityType
  };
  const period = getDashboardPeriod(filters);
  const registeredStudents = getRegisteredStudents(filters);
  const allPeriodActivities = getActivitiesForPeriod(state.derived.activities, period, filters);
  const activeStudentIds = getActiveStudents(allPeriodActivities);
  const activeRate = calculateActiveStudentRate(activeStudentIds.length, registeredStudents.length);
  const averageDistance = calculateAverageDistancePerActiveStudent(allPeriodActivities, activeStudentIds.length);
  const periodChallenges = getChallengesForPeriod(state.derived.challenges, period);
  const challengeStats = calculateChallengeCompletionRate(periodChallenges.length ? periodChallenges : state.derived.challenges);
  const activityLevelRows = groupStudentsByActivityLevel(registeredStudents, allPeriodActivities);
  const consistentStudents = activityLevelRows.find((row) => row.key === "moderate")?.count + activityLevelRows.find((row) => row.key === "active")?.count || 0;
  const consistencyRate = registeredStudents.length ? (consistentStudents / registeredStudents.length) * 100 : 0;
  const health = calculateStudentFitnessHealthScore({
    activeRate,
    challengeCompletionRate: challengeStats.rate,
    consistencyRate,
    hasRegisteredStudents: registeredStudents.length > 0,
    hasChallengeData: challengeStats.joined > 0,
    hasActivityData: allPeriodActivities.length > 0
  });

  return {
    filters,
    period,
    registeredStudents,
    allPeriodActivities,
    activeStudentIds,
    activeRate,
    inactiveStudents: Math.max(0, registeredStudents.length - activeStudentIds.length),
    averageDistance,
    challengeStats,
    consistencyRate,
    health,
    activityLevelRows,
    collegeRows: groupParticipationByCollege(registeredStudents, allPeriodActivities),
    heatmap: buildDayTimeHeatmap(allPeriodActivities),
    distanceDistribution: buildDistanceDistribution(allPeriodActivities),
    monthlyTrend: groupActivitiesByMonth(state.derived.activities.filter((activity) => filterCollegeAndType(activity, filters))),
    challengeRows: buildChallengeSummaryRows(periodChallenges.length ? periodChallenges : state.derived.challenges, allPeriodActivities)
  };
}

function renderDashboard() {
  const model = buildDashboardModel();
  const status = statusForRate(model.activeRate);

  setText("kpiRegisteredStudents", formatInteger(model.registeredStudents.length));
  setText("kpiRegisteredSub", model.filters.college === "all" ? "Total UniMove students" : model.filters.college);
  setText("kpiActiveStudents", formatInteger(model.activeStudentIds.length));
  setText("kpiActiveSub", `${formatInteger(model.allPeriodActivities.length)} activities in period`);
  setText("kpiActiveRate", `${formatPercent(model.activeRate)}%`);
  setText("kpiActiveRateStatus", status);
  setText("kpiAverageDistance", `${formatDecimal(model.averageDistance)} km`);
  setText("kpiAverageDistanceSub", `${formatDecimal(totalDistance(model.allPeriodActivities))} km total`);
  setText("kpiChallengeCompletion", `${formatPercent(model.challengeStats.rate)}%`);
  setText("kpiChallengeSub", `${formatInteger(model.challengeStats.completed)} completed / ${formatInteger(model.challengeStats.joined)} joined`);
  setText("kpiHealthScore", formatInteger(model.health.score));
  setText("kpiHealthStatus", model.health.status);

  renderParticipationMeter(model);
  renderStudentDistanceTrend(model);
  renderActivityLevelChart(model);
  renderCollegeParticipationChart(model);
  renderDayTimeHeatmap(model.heatmap);
  renderDistanceDistributionChart(model);
  renderChallengeFunnel("challengeFunnelChart", model);
  renderChallengeFunnelSteps(model);
  renderDashboardChallengePerformance(model.challengeRows);
  renderMonthlyInsight(model);
}

function renderParticipationMeter(model) {
  const registered = model.registeredStudents.length;
  const active = model.activeStudentIds.length;
  const inactive = model.inactiveStudents;
  const activeRate = registered ? Math.max(0, Math.min(100, model.activeRate)) : 0;
  const inactiveRate = registered ? (inactive / registered) * 100 : 0;
  const meter = $("participationMeter");
  const activeBar = $("participationActiveBar");

  setText("participationRate", `${formatPercent(activeRate)}%`);
  setText("participationSummary", registered
    ? `${formatInteger(active)} of ${formatInteger(registered)} registered students recorded activity in this period.`
    : "No registered student data is available for this period.");

  if (meter) {
    meter.setAttribute("aria-valuenow", String(Math.round(activeRate)));
    meter.setAttribute("aria-valuetext", `${formatPercent(activeRate)}% active, ${formatPercent(inactiveRate)}% inactive`);
  }
  if (activeBar) activeBar.style.width = `${activeRate}%`;

  const status = registered ? statusForRate(activeRate) : "Needs Data";
  if ($("participationStatus")) $("participationStatus").innerHTML = renderStatusPill(status);
  $("participationBreakdown").innerHTML = [
    ["active", "Active", active, activeRate],
    ["inactive", "Inactive", inactive, inactiveRate]
  ].map(([className, label, value, percent]) => `
    <div class="participation-row">
      <span class="participation-label"><i class="participation-swatch ${className}" aria-hidden="true"></i>${escapeHtml(label)}</span>
      <strong>${formatInteger(value)} <small>${formatPercent(percent)}%</small></strong>
    </div>
  `).join("");
}

function renderStudentDistanceTrend(model) {
  const rows = model.monthlyTrend.slice(-12);
  const latest = rows.at(-1) || { distance: 0 };
  const previous = rows.at(-2) || null;
  const delta = $("distanceTrendDelta");

  setText("distanceTrendValue", `${formatDecimal(latest.distance)} km`);
  if (delta) {
    delta.className = "trend-delta neutral";
    if (!previous) {
      delta.textContent = "No previous month";
    } else if (previous.distance === 0) {
      delta.textContent = latest.distance > 0 ? "New distance this month" : "No change";
      if (latest.distance > 0) delta.className = "trend-delta positive";
    } else {
      const change = ((latest.distance - previous.distance) / previous.distance) * 100;
      delta.textContent = `${change > 0 ? "+" : ""}${formatPercent(change)}% vs previous`;
      delta.className = `trend-delta ${change > 0 ? "positive" : change < 0 ? "negative" : "neutral"}`;
    }
  }

  upsertChart("studentDistanceTrendChart", {
    type: "line",
    data: {
      labels: rows.map((row) => row.label),
      datasets: [{
        label: "Distance (km)",
        data: rows.map((row) => round(row.distance)),
        borderColor: "#0f766e",
        backgroundColor: "#0f766e",
        borderWidth: 2.5,
        pointRadius: rows.length <= 4 ? 4 : 2.5,
        pointHoverRadius: 5,
        pointBackgroundColor: "#ffffff",
        pointBorderColor: "#0f766e",
        pointBorderWidth: 2,
        tension: 0.28,
        fill: false
      }]
    },
    options: distanceTrendOptions()
  });
}

function renderActivityLevelChart(model) {
  upsertChart("activityLevelChart", {
    type: "bar",
    data: {
      labels: model.activityLevelRows.map((row) => row.label),
      datasets: [{
        label: "Students",
        data: model.activityLevelRows.map((row) => row.count),
        backgroundColor: ["#e5e7eb", "#bfdbfe", "#93c5fd", "#2563eb"],
        borderRadius: 8
      }]
    },
    options: horizontalBarOptions()
  });
}

function renderCollegeParticipationChart(model) {
  const rows = model.collegeRows.slice(0, 8);
  upsertChart("collegeParticipationChart", {
    type: "bar",
    data: {
      labels: rows.map((row) => row.collegeName),
      datasets: [{
        label: "Km per registered student",
        data: rows.map((row) => round(row.kmPerStudent)),
        backgroundColor: "#2563eb",
        borderRadius: 8
      }]
    },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label(context) {
              const row = rows[context.dataIndex];
              return `${formatDecimal(row.kmPerStudent)} km/student, ${formatDecimal(row.averageDistance)} km/active student, ${formatDecimal(row.totalDistance)} km total`;
            }
          }
        }
      },
      scales: {
        x: { beginAtZero: true, ticks: { callback: (value) => `${value} km` }, grid: { color: "#e5edf7" } },
        y: { grid: { display: false }, ticks: { color: "#334155", font: { weight: 600 } } }
      }
    }
  });
}

function renderDayTimeHeatmap(rows) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  const html = [
    `<div class="heatmap-cell heatmap-label"></div>`,
    ...TIME_BLOCKS.map((block) => `<div class="heatmap-cell heatmap-label">${block}</div>`)
  ];

  DAY_LABELS.forEach((day) => {
    html.push(`<div class="heatmap-cell heatmap-day">${day}</div>`);
    TIME_BLOCKS.forEach((block) => {
      const item = rows.find((row) => row.day === day && row.block === block) || { count: 0 };
      const intensity = item.count / max;
      const alpha = 0.08 + (intensity * 0.74);
      const textColor = intensity > 0.55 ? "#ffffff" : "#0f172a";
      html.push(`<div class="heatmap-cell heatmap-value" style="background-color: rgba(37, 99, 235, ${alpha.toFixed(2)}); color: ${textColor}"><strong>${formatInteger(item.count)}</strong></div>`);
    });
  });

  $("dayTimeHeatmap").innerHTML = html.join("");
}

function renderDistanceDistributionChart(model) {
  upsertChart("distanceDistributionChart", {
    type: "bar",
    data: {
      labels: model.distanceDistribution.map((row) => row.label),
      datasets: [{ label: "Activities", data: model.distanceDistribution.map((row) => row.count), backgroundColor: "#0f766e", borderRadius: 8 }]
    },
    options: standardBarOptions()
  });
}

function renderChallengeFunnel(chartId, model) {
  const steps = buildChallengeFunnel(model);
  upsertChart(chartId, {
    type: "bar",
    data: {
      labels: steps.map((step) => step.label),
      datasets: [{ label: "Students", data: steps.map((step) => step.value), backgroundColor: ["#0f172a", "#2563eb", "#0f766e", "#7c3aed"], borderRadius: 8 }]
    },
    options: horizontalBarOptions()
  });
}

function renderChallengeFunnelSteps(model) {
  const steps = buildChallengeFunnel(model);
  $("challengeFunnelSteps").innerHTML = steps.map((step, index) => `
    <div class="funnel-step">
      <span>${index + 1}</span>
      <div><strong>${formatInteger(step.value)}</strong><small>${escapeHtml(step.label)}</small></div>
    </div>
  `).join("");
}

function renderDashboardChallengePerformance(rows) {
  const body = $("dashboardChallengePerformanceBody");
  body.innerHTML = rows.length ? rows.slice(0, 6).map((row) => `
    <tr>
      <td>${escapeHtml(row.title)}</td>
      <td>${formatInteger(row.participants)}</td>
      <td>${formatPercent(row.completionRate)}%</td>
      <td>${formatDecimal(row.totalDistance)} km</td>
      <td>${renderStatusPill(row.status)}</td>
    </tr>
  `).join("") : `<tr><td colspan="5" class="empty-cell">No challenge performance data is available.</td></tr>`;
}

function renderMonthlyInsight(model) {
  const insight = buildMonthlyInsight(model);
  setText("monthlyInsightText", insight.summary);
  $("recommendedActions").innerHTML = insight.actions.map((action) => `
    <div class="action-item">
      <span class="material-symbols-rounded" aria-hidden="true">${escapeHtml(action.icon)}</span>
      <span>${escapeHtml(action.text)}</span>
    </div>
  `).join("");
}

function renderStudents() {
  const rows = getFilteredStudents();
  setText("studentsResultCount", `${formatInteger(rows.length)} students shown`);
  const body = $("studentsTableBody");
  body.innerHTML = rows.length ? rows.map((student) => `
    <tr>
      <td><div class="person-cell"><span>${escapeHtml(getInitials(student.name))}</span><strong>${escapeHtml(student.name)}</strong></div></td>
      <td>${escapeHtml(student.email || "-")}</td>
      <td>${escapeHtml(student.collegeName || "Unknown")}</td>
      <td>${renderStatusPill(student.status)}</td>
      <td>${escapeHtml(formatDateTime(student.lastActiveAt))}</td>
      <td>${formatDecimal(student.totalDistanceKm)} km</td>
      <td>${formatInteger(student.monthActivities)}</td>
      <td>
        <div class="row-actions">
          <button class="row-btn" data-open-student="${escapeHtml(student.id)}" type="button">View</button>
        </div>
      </td>
    </tr>
  `).join("") : `<tr><td colspan="8" class="empty-cell">No students match the current filters.</td></tr>`;
}

function getFilteredStudents() {
  const filters = state.filters.students;
  return state.derived.students.filter((student) => {
    if (filters.college !== "all" && student.collegeName !== filters.college) return false;
    if (filters.status !== "all" && student.status !== filters.status) return false;
    if (!filters.search) return true;
    const haystack = `${student.name} ${student.email} ${student.collegeName}`.toLowerCase();
    return haystack.includes(filters.search);
  });
}

function openStudentDrawer(studentId) {
  const student = state.derived.students.find((row) => row.id === studentId);
  if (!student) return;
  setText("drawerName", student.name);
  setText("drawerEmail", student.email || "No email available");
  setText("drawerDistance", `${formatDecimal(student.totalDistanceKm)} km`);
  setText("drawerMonthActivities", formatInteger(student.monthActivities));
  setText("drawerStatus", titleCase(student.status));
  setText("drawerChallengeCount", formatInteger(student.joinedChallenges.length));

  $("drawerProfile").innerHTML = [
    ["College", student.collegeName || "Unknown"],
    ["Account status", titleCase(student.status)],
    ["Registered", formatDateTime(student.createdAt)],
    ["Last active", formatDateTime(student.lastActiveAt)]
  ].map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("");

  $("drawerRecentActivities").innerHTML = student.sessions.length ? student.sessions.slice(0, 5).map((activity) => `
    <article class="mini-card">
      <strong>${formatDecimal(activity.distanceKm)} km ${escapeHtml(activity.activityType)}</strong>
      <small>${escapeHtml(formatDateTime(activity.activityDate))} · ${escapeHtml(formatDuration(activity.durationSec))}</small>
    </article>
  `).join("") : `<div class="empty-note">No recent activity.</div>`;

  $("drawerChallenges").innerHTML = student.challengeProgress.length ? student.challengeProgress.slice(0, 5).map((entry) => {
    const challenge = state.derived.challenges.find((row) => row.id === entry.challengeId);
    return `<article class="mini-card"><strong>${escapeHtml(challenge?.title || entry.challengeId || "Unknown challenge")}</strong><small>${escapeHtml(entry.status || "Joined")} · ${formatPercent(numberOr(entry.progress))}% progress</small></article>`;
  }).join("") : `<div class="empty-note">No joined challenges.</div>`;

  $("drawerBackdrop")?.classList.remove("hidden");
  $("studentDrawer")?.classList.remove("hidden");
  $("studentDrawer")?.setAttribute("aria-hidden", "false");
}

function closeStudentDrawer() {
  $("drawerBackdrop")?.classList.add("hidden");
  $("studentDrawer")?.classList.add("hidden");
  $("studentDrawer")?.setAttribute("aria-hidden", "true");
}

function renderActivities() {
  const rows = getFilteredActivities();
  const avgDistance = rows.length ? totalDistance(rows) / rows.length : 0;
  const avgDuration = rows.length ? rows.reduce((sum, row) => sum + row.durationSec, 0) / rows.length : 0;
  const paceRows = rows.filter((row) => row.paceMinKm > 0);
  const avgPace = paceRows.length ? paceRows.reduce((sum, row) => sum + row.paceMinKm, 0) / paceRows.length : 0;
  const activeStudents = new Set(rows.map((row) => row.userId).filter(Boolean)).size;

  setText("activitiesTotal", formatInteger(rows.length));
  setText("activitiesActiveStudents", formatInteger(activeStudents));
  setText("activitiesTotalDistance", `${formatDecimal(totalDistance(rows))} km`);
  setText("activitiesAverageDistance", `${formatDecimal(avgDistance)} km`);
  setText("activitiesAverageDuration", `${formatInteger(Math.round(avgDuration / 60))} min`);
  setText("activitiesAveragePace", formatDecimal(avgPace));
  setText("activitiesResultCount", `${formatInteger(rows.length)} records shown`);

  renderActivityCharts(rows);
  renderActivitiesTable(rows);
}

function getFilteredActivities() {
  const filters = state.filters.activities;
  return state.derived.activities.filter((activity) => {
    if (!isWithinRange(activity.activityDate, filters.range)) return false;
    if (filters.college !== "all" && activity.collegeName !== filters.college) return false;
    if (filters.activityType !== "all" && activity.activityType !== filters.activityType) return false;
    if (filters.quality === "long" && activity.distanceKm <= 5) return false;
    if (filters.quality === "short" && activity.distanceKm >= 3) return false;
    return true;
  });
}

function renderActivityCharts(rows) {
  const distanceDistribution = buildDistanceDistribution(rows);
  upsertChart("activityDistanceHistogramChart", {
    type: "bar",
    data: { labels: distanceDistribution.map((row) => row.label), datasets: [{ label: "Activities", data: distanceDistribution.map((row) => row.count), backgroundColor: "#2563eb", borderRadius: 8 }] },
    options: standardBarOptions()
  });

  const paceRows = buildPaceDistribution(rows);
  upsertChart("paceDistributionChart", {
    type: "bar",
    data: { labels: paceRows.map((row) => row.label), datasets: [{ label: "Activities", data: paceRows.map((row) => row.count), backgroundColor: "#0f766e", borderRadius: 8 }] },
    options: standardBarOptions()
  });

}

function renderActivitiesTable(rows) {
  const body = $("activitiesTableBody");
  body.innerHTML = rows.length ? rows.slice(0, 80).map((activity) => `
    <tr>
      <td>${escapeHtml(activity.userName)}</td>
      <td>${escapeHtml(activity.collegeName || "Unknown")}</td>
      <td>${escapeHtml(formatDateTime(activity.activityDate))}</td>
      <td>${formatDecimal(activity.distanceKm)} km</td>
      <td>${escapeHtml(formatDuration(activity.durationSec))}</td>
      <td>${activity.paceMinKm ? `${formatDecimal(activity.paceMinKm)} min/km` : "-"}</td>
      <td>${escapeHtml(activity.activityType || "-")}</td>
      <td>${activity.userId ? `<button class="row-btn" data-open-student="${escapeHtml(activity.userId)}" type="button">View</button>` : "-"}</td>
    </tr>
  `).join("") : `<tr><td colspan="8" class="empty-cell">No activity records match the current filters.</td></tr>`;
}

function renderChallenges() {
  const challenges = state.derived.challenges;
  const participantTotal = challenges.reduce((sum, challenge) => sum + challenge.participantCount, 0);
  setText("challengesTotal", formatInteger(challenges.length));
  setText("challengesActive", formatInteger(challenges.filter((challenge) => challenge.status === "active").length));
  setText("challengesUpcoming", formatInteger(challenges.filter((challenge) => challenge.status === "upcoming").length));
  setText("challengesParticipants", formatInteger(participantTotal));

  renderChallengeMiniCards("activeChallengeCards", challenges.filter((challenge) => challenge.status === "active"));
  renderChallengeMiniCards("upcomingChallengeCards", challenges.filter((challenge) => challenge.status === "upcoming"));
  renderChallengeMiniCards("endedChallengeCards", challenges.filter((challenge) => challenge.status === "ended"));

  const model = buildDashboardModel();
  renderChallengeFunnel("challengeFunnelPageChart", model);
  renderChallengeAnalyticsCharts(challenges);
  renderChallengeTable(challenges);
  renderChallengeInsight(challenges);
}

function renderChallengeMiniCards(id, rows) {
  $(id).innerHTML = rows.length ? rows.slice(0, 4).map((challenge) => `
    <article class="mini-card">
      <strong>${escapeHtml(challenge.title || "Untitled challenge")}</strong>
      <small>${formatInteger(challenge.participantCount)} participants · ${formatPercent(challenge.completionRate)}% completion</small>
    </article>
  `).join("") : `<div class="empty-note">No challenges in this group.</div>`;
}

function renderChallengeAnalyticsCharts(challenges) {
  const rows = [...challenges].sort((left, right) => right.participantCount - left.participantCount).slice(0, 8);
  upsertChart("challengeCompletionChart", {
    type: "bar",
    data: { labels: rows.map((row) => truncate(row.title || "Challenge", 24)), datasets: [{ label: "Completion rate", data: rows.map((row) => round(row.completionRate)), backgroundColor: "#0f766e", borderRadius: 8 }] },
    options: { ...standardBarOptions(), scales: { ...standardBarOptions().scales, y: { ...standardBarOptions().scales.y, max: 100, ticks: { callback: (value) => `${value}%` } } } }
  });
  upsertChart("challengeParticipantsChart", {
    type: "bar",
    data: { labels: rows.map((row) => truncate(row.title || "Challenge", 24)), datasets: [{ label: "Participants", data: rows.map((row) => row.participantCount), backgroundColor: "#2563eb", borderRadius: 8 }] },
    options: standardBarOptions()
  });
}

function renderChallengeTable(challenges) {
  const body = $("challengeTableBody");
  body.innerHTML = challenges.length ? challenges.map((challenge) => `
    <tr>
      <td>${escapeHtml(challenge.title || "Untitled challenge")}</td>
      <td>${escapeHtml(formatDateTime(challenge.startDateObj))}</td>
      <td>${escapeHtml(formatDateTime(challenge.endDateObj))}</td>
      <td>${formatDecimal(challenge.targetDistanceKm)} km</td>
      <td>${formatInteger(challenge.participantCount)}</td>
      <td>${formatPercent(challenge.completionRate)}%</td>
      <td>${renderStatusPill(challenge.status)}</td>
    </tr>
  `).join("") : `<tr><td colspan="7" class="empty-cell">No challenges are available.</td></tr>`;
}

function renderChallengeInsight(challenges) {
  const best = [...challenges].filter((challenge) => challenge.participantCount > 0).sort((left, right) => right.completionRate - left.completionRate)[0];
  const attention = [...challenges].filter((challenge) => challenge.participantCount > 0).sort((left, right) => left.completionRate - right.completionRate)[0];
  if (best && attention && best.id !== attention.id) {
    setText("challengeInsightText", `${best.title || "Top challenge"} has the strongest completion rate, while ${attention.title || "one challenge"} needs attention. Consider easier targets or longer duration for low-completion challenges.`);
  } else {
    setText("challengeInsightText", "Challenge insight will appear when participants and completions are available.");
  }
}

async function createChallengeFromForm(event) {
  event.preventDefault();
  const title = $("challengeTitle")?.value.trim();
  const description = $("challengeDescription")?.value.trim() || "";
  const targetDistanceKm = Number.parseFloat($("challengeTarget")?.value || "");
  const startValue = $("challengeStart")?.value;
  const endValue = $("challengeEnd")?.value;
  const isActive = $("challengeActive")?.value === "true";
  const message = $("createChallengeMsg");

  if (!title || !Number.isFinite(targetDistanceKm) || !startValue || !endValue) {
    if (message) message.textContent = "Fill in the challenge name, target distance, start date, and end date.";
    return;
  }

  const startDate = new Date(`${startValue}T00:00:00`);
  const endDate = new Date(`${endValue}T23:59:59`);
  if (endDate <= startDate) {
    if (message) message.textContent = "End date must be later than start date.";
    return;
  }

  try {
    if (message) message.textContent = "Creating challenge...";
    await addDoc(collection(db, "challenges"), {
      title,
      description,
      targetDistanceKm,
      startDate: Timestamp.fromDate(startDate),
      endDate: Timestamp.fromDate(endDate),
      isActive,
      createdAt: Timestamp.fromDate(new Date())
    });
    $("createChallengeForm")?.reset();
    if (message) message.textContent = "Challenge created successfully.";
    await loadDashboardData();
  } catch (error) {
    console.error("Failed to create challenge:", error);
    if (message) message.textContent = "Failed to create challenge. Check Firestore rules.";
  }
}

function syncReportConfigurationUi() {
  const filters = state.filters.reports;
  const values = {
    reportTypeFilter: filters.reportType,
    reportPeriodMode: filters.periodMode,
    reportMonthFilter: filters.monthKey,
    reportStartDate: filters.startDate,
    reportEndDate: filters.endDate,
    reportCollegeFilter: filters.college,
    reportActivityTypeFilter: filters.activityType,
    reportFormatFilter: filters.format
  };

  Object.entries(values).forEach(([id, value]) => {
    const control = $(id);
    if (control && value != null) control.value = value;
  });

  updateReportPeriodFields();
  updateReportFormatHint();
}

function updateReportPeriodFields() {
  const filters = state.filters.reports;
  const isCustom = filters.periodMode === "custom";

  if (isCustom && (!filters.startDate || !filters.endDate)) {
    const period = monthPeriod(filters.monthKey || state.meta.activityMonthKey || state.meta.currentMonthKey);
    filters.startDate = filters.startDate || toDateInputValue(period.start);
    filters.endDate = filters.endDate || toDateInputValue(period.end);
    if ($("reportStartDate")) $("reportStartDate").value = filters.startDate;
    if ($("reportEndDate")) $("reportEndDate").value = filters.endDate;
  }

  $("reportMonthField")?.classList.toggle("hidden", isCustom);
  $("reportStartDateField")?.classList.toggle("hidden", !isCustom);
  $("reportEndDateField")?.classList.toggle("hidden", !isCustom);
  $("reportStartDate")?.toggleAttribute("required", isCustom);
  $("reportEndDate")?.toggleAttribute("required", isCustom);
}

function updateReportFormatHint() {
  const isPdf = state.filters.reports.format === "pdf";
  setText("reportFormatTitle", isPdf ? "PDF Report" : "Excel/CSV Report");
  setText(
    "reportFormatHint",
    isPdf
      ? "Formal summary for printing or saving as PDF."
      : "Structured rows for spreadsheet analysis and record checking."
  );
}

function getConfiguredReportModel() {
  const filters = state.filters.reports;
  const customPeriod = filters.periodMode === "custom";
  return buildDashboardModel({
    monthKey: filters.monthKey,
    startDate: customPeriod ? filters.startDate : "",
    endDate: customPeriod ? filters.endDate : "",
    college: filters.college,
    activityType: filters.activityType
  });
}

function validateReportConfiguration() {
  const filters = state.filters.reports;
  if (!REPORT_DEFINITIONS[filters.reportType]) return "Choose a valid report type.";
  if (!new Set(["pdf", "csv"]).has(filters.format)) return "Choose a valid export format.";
  if (filters.periodMode === "month" && !filters.monthKey) return "Choose a report month.";
  if (filters.periodMode === "custom") {
    if (!filters.startDate || !filters.endDate) return "Choose both a start date and an end date.";
    if (parseDateInput(filters.startDate) > parseDateInput(filters.endDate, true)) return "End date must be on or after the start date.";
  }
  return "";
}

function renderReportPreview() {
  const preview = $("reportPreview");
  if (!preview) return;

  const validationMessage = validateReportConfiguration();
  if (validationMessage) {
    preview.innerHTML = `<div class="report-preview-empty">${escapeHtml(validationMessage)}</div>`;
    setText("reportMessage", validationMessage);
    return;
  }

  const model = getConfiguredReportModel();
  const definition = REPORT_DEFINITIONS[state.filters.reports.reportType];
  const generatedAt = new Date();
  preview.innerHTML = buildOfficialReportHtml(definition, model, generatedAt);
  setText("reportMessage", `${definition.title} for ${formatReportPeriod(model.period)}.`);
}

function buildOfficialReportHtml(definition, model, generatedAt) {
  const quality = buildActivityQualitySummary(model.allPeriodActivities);
  const insight = buildMonthlyInsight(model);
  const metrics = buildReportMetrics(state.filters.reports.reportType, model, quality);
  const executiveSummary = buildReportExecutiveSummary(state.filters.reports.reportType, model, quality);
  const recommendations = buildReportRecommendations(model, quality);
  const adminName = state.admin?.name || state.admin?.email || "Authorized administrator";
  const adminEmail = state.admin?.email || "Email not provided";

  const collegeRows = model.collegeRows.map((row) => ({
    college: row.collegeName,
    registered: formatInteger(row.registered),
    active: formatInteger(row.activeStudents),
    rate: `${formatPercent(row.activeRate)}%`,
    average: `${formatDecimal(row.averageDistance)} km`,
    total: `${formatDecimal(row.totalDistance)} km`
  }));
  const challengeRows = model.challengeRows.map((row) => ({
    challenge: row.title,
    participants: formatInteger(row.participants),
    completion: `${formatPercent(row.completionRate)}%`,
    distance: `${formatDecimal(row.totalDistance)} km`,
    status: row.status
  }));
  const qualityRows = quality.issueRows.map((row) => ({
    issue: row.label,
    records: formatInteger(row.count),
    share: `${formatPercent(row.share)}%`
  }));

  return `
    <article class="official-report-document">
      <header class="official-report-header">
        <div class="official-report-brand">
          <span class="material-symbols-rounded" aria-hidden="true">monitor_heart</span>
          <div><strong>UniMove Admin</strong><small>Pusat Sukan UKM</small></div>
        </div>
        <span class="official-report-label">Official Admin Report</span>
      </header>

      <div class="official-report-title">
        <h2>${escapeHtml(definition.title)}</h2>
        <p>${escapeHtml(formatReportPeriod(model.period))}</p>
      </div>

      <dl class="official-report-meta">
        <div><dt>Generated date</dt><dd>${escapeHtml(formatDateTime(generatedAt))}</dd></div>
        <div><dt>Generated by</dt><dd>${escapeHtml(adminName)}<small>${escapeHtml(adminEmail)}</small></dd></div>
        <div><dt>College scope</dt><dd>${escapeHtml(state.filters.reports.college === "all" ? "All colleges" : state.filters.reports.college)}</dd></div>
        <div><dt>Activity scope</dt><dd>${escapeHtml(state.filters.reports.activityType === "all" ? "All activity types" : state.filters.reports.activityType)}</dd></div>
      </dl>

      <section class="official-report-section">
        <h3>Executive Summary</h3>
        <p>${escapeHtml(executiveSummary)}</p>
      </section>

      <section class="official-report-section">
        <h3>Key Metrics</h3>
        <div class="official-report-metrics">
          ${metrics.map((metric) => `<div><span>${escapeHtml(metric.label)}</span><strong>${escapeHtml(metric.value)}</strong></div>`).join("")}
        </div>
      </section>

      <section class="official-report-section">
        <h3>Participation Analysis</h3>
        <p>${escapeHtml(buildParticipationAnalysis(model))}</p>
      </section>

      <section class="official-report-section report-table-section">
        <h3>College Participation</h3>
        ${buildReportTable(
          [
            ["college", "College"], ["registered", "Registered"], ["active", "Active"],
            ["rate", "Active Rate"], ["average", "Avg / Active"], ["total", "Total Distance"]
          ],
          collegeRows,
          "No college participation data is available for this period."
        )}
      </section>

      <section class="official-report-section report-table-section">
        <h3>Challenge Performance</h3>
        ${buildReportTable(
          [["challenge", "Challenge"], ["participants", "Participants"], ["completion", "Completion"], ["distance", "Distance"], ["status", "Status"]],
          challengeRows,
          "No challenge performance data is available for this period."
        )}
      </section>

      <section class="official-report-section report-table-section">
        <h3>Activity Data Quality</h3>
        <p>${formatInteger(quality.flaggedRecords)} of ${formatInteger(quality.totalRecords)} records require review. This PDF contains aggregate quality counts only.</p>
        ${buildReportTable(
          [["issue", "Quality Check"], ["records", "Records"], ["share", "Share of Records"]],
          qualityRows,
          "No activity quality issues were detected for this period."
        )}
      </section>

      <section class="official-report-section">
        <h3>Recommended Actions</h3>
        <ol class="official-report-actions">${recommendations.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ol>
      </section>

      <footer class="official-report-footer">
        <span>UniMove Admin · Pusat Sukan UKM</span>
        <span>Aggregate programme report</span>
      </footer>
    </article>
  `;
}

function buildReportMetrics(reportType, model, quality) {
  const totalKm = `${formatDecimal(totalDistance(model.allPeriodActivities))} km`;
  const common = [
    { label: "Active Students", value: formatInteger(model.activeStudentIds.length) },
    { label: "Active Rate", value: `${formatPercent(model.activeRate)}%` },
    { label: "Total Distance", value: totalKm }
  ];

  if (reportType === "college-participation") {
    return [
      { label: "Colleges", value: formatInteger(model.collegeRows.filter((row) => row.registered > 0).length) },
      ...common,
      { label: "Activity Records", value: formatInteger(model.allPeriodActivities.length) }
    ];
  }
  if (reportType === "challenge-performance") {
    return [
      { label: "Challenges", value: formatInteger(model.challengeRows.length) },
      { label: "Participants", value: formatInteger(model.challengeStats.joined) },
      { label: "Completed", value: formatInteger(model.challengeStats.completed) },
      { label: "Completion Rate", value: `${formatPercent(model.challengeStats.rate)}%` },
      { label: "Total Distance", value: totalKm }
    ];
  }
  if (reportType === "activity-data-quality") {
    return [
      { label: "Activity Records", value: formatInteger(quality.totalRecords) },
      { label: "Clean Records", value: formatInteger(quality.cleanRecords) },
      { label: "Flagged Records", value: formatInteger(quality.flaggedRecords) },
      { label: "Clean Rate", value: `${formatPercent(quality.cleanRate)}%` },
      { label: "GPS Issues", value: formatInteger(quality.counts.gpsIssue || 0) }
    ];
  }
  return [
    { label: "Registered Students", value: formatInteger(model.registeredStudents.length) },
    ...common,
    { label: "Challenge Completion", value: `${formatPercent(model.challengeStats.rate)}%` }
  ];
}

function buildReportExecutiveSummary(reportType, model, quality) {
  const period = formatReportPeriod(model.period);
  const totalKm = formatDecimal(totalDistance(model.allPeriodActivities));
  if (reportType === "college-participation") {
    const leader = model.collegeRows.find((row) => row.totalDistance > 0);
    return `${period} recorded ${formatInteger(model.activeStudentIds.length)} active students and ${totalKm} km across the selected college scope.${leader ? ` ${leader.collegeName} recorded the highest total distance at ${formatDecimal(leader.totalDistance)} km.` : " No college activity was recorded."}`;
  }
  if (reportType === "challenge-performance") {
    return `${period} included ${formatInteger(model.challengeRows.length)} challenges in scope. ${formatInteger(model.challengeStats.completed)} of ${formatInteger(model.challengeStats.joined)} joined participants completed a challenge, producing a ${formatPercent(model.challengeStats.rate)}% completion rate.`;
  }
  if (reportType === "activity-data-quality") {
    return `${period} contains ${formatInteger(quality.totalRecords)} activity records. ${formatInteger(quality.cleanRecords)} passed all available quality checks and ${formatInteger(quality.flaggedRecords)} require review. Individual activity details are excluded from this PDF preview.`;
  }
  return `${period} recorded ${formatInteger(model.activeStudentIds.length)} active students from ${formatInteger(model.registeredStudents.length)} registered students. They completed ${formatInteger(model.allPeriodActivities.length)} activities covering ${totalKm} km, with a ${formatPercent(model.challengeStats.rate)}% challenge completion rate.`;
}

function buildParticipationAnalysis(model) {
  const average = formatDecimal(model.averageDistance);
  const inactive = formatInteger(model.inactiveStudents);
  return `${formatInteger(model.activeStudentIds.length)} students were active during the selected period, representing ${formatPercent(model.activeRate)}% of registered students in scope. Average distance per active student was ${average} km. ${inactive} registered students had no qualifying activity in this period.`;
}

function buildReportRecommendations(model, quality) {
  const recommendations = buildMonthlyInsight(model).actions.map((item) => item.text);
  if (quality.flaggedRecords > 0) recommendations.unshift(`Review ${formatInteger(quality.flaggedRecords)} flagged activity records before using detailed data for operational decisions.`);
  return [...new Set(recommendations)].slice(0, 4);
}

function buildActivityQualitySummary(activities) {
  const counts = { gpsIssue: 0, gpsMissing: 0, distanceMissing: 0, durationMissing: 0, paceMissing: 0 };
  let flaggedRecords = 0;

  activities.forEach((activity) => {
    const issues = getActivityQualityIssues(activity);
    if (issues.length) flaggedRecords += 1;
    issues.forEach((issue) => { counts[issue.key] += 1; });
  });

  const totalRecords = activities.length;
  const issueRows = [
    { key: "gpsIssue", label: "GPS accuracy issue" },
    { key: "gpsMissing", label: "GPS status not provided" },
    { key: "distanceMissing", label: "Distance missing or zero" },
    { key: "durationMissing", label: "Duration missing or zero" },
    { key: "paceMissing", label: "Pace unavailable" }
  ].map((row) => ({ ...row, count: counts[row.key], share: totalRecords ? (counts[row.key] / totalRecords) * 100 : 0 }));

  return {
    counts,
    totalRecords,
    flaggedRecords,
    cleanRecords: Math.max(0, totalRecords - flaggedRecords),
    cleanRate: totalRecords ? ((totalRecords - flaggedRecords) / totalRecords) * 100 : 0,
    issueRows
  };
}

function getActivityQualityIssues(activity) {
  const issues = [];
  if (activity.gpsStatus === "GPS Issue") issues.push({ key: "gpsIssue", label: "GPS accuracy issue" });
  if (activity.gpsStatus === "Not provided") issues.push({ key: "gpsMissing", label: "GPS status not provided" });
  if (numberOr(activity.distanceKm) <= 0) issues.push({ key: "distanceMissing", label: "Distance missing or zero" });
  if (numberOr(activity.durationSec) <= 0) issues.push({ key: "durationMissing", label: "Duration missing or zero" });
  if (numberOr(activity.paceMinKm) <= 0) issues.push({ key: "paceMissing", label: "Pace unavailable" });
  return issues;
}

function buildReportTable(columns, rows, emptyMessage) {
  if (!rows.length) return `<p class="official-report-empty">${escapeHtml(emptyMessage)}</p>`;
  return `
    <div class="official-report-table-wrap">
      <table class="official-report-table">
        <thead><tr>${columns.map(([, label]) => `<th>${escapeHtml(label)}</th>`).join("")}</tr></thead>
        <tbody>${rows.map((row) => `<tr>${columns.map(([key]) => `<td>${escapeHtml(row[key] ?? "-")}</td>`).join("")}</tr>`).join("")}</tbody>
      </table>
    </div>
  `;
}

function formatReportPeriod(period) {
  if (!period?.start && !period?.end) return period?.label || "All available data";
  if (state.filters.reports.periodMode === "month") return formatMonthLabel(state.filters.reports.monthKey);
  const start = period.start ? formatDateTime(period.start) : "Start";
  const end = period.end ? formatDateTime(period.end) : "End";
  return `${start} to ${end}`;
}

function toDateInputValue(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function renderSettings() {
  const warnings = state.meta.warnings.length ? state.meta.warnings : ["No Firestore warnings from the latest load."];
  const exclusionSummary = summarizeExcludedUsers(state.meta.excludedUsers);
  $("settingsSystemStatus").innerHTML = [
    `Last sync: ${formatDateTime(state.meta.lastSyncAt)}`,
    `Students loaded: ${formatInteger(state.derived.students.length)}`,
    `User profiles excluded from student tally: ${exclusionSummary}`,
    `Activities loaded: ${formatInteger(state.derived.activities.length)}`,
    `Challenges loaded: ${formatInteger(state.derived.challenges.length)}`,
    ...warnings
  ].map((item) => `<div class="system-status-item">${escapeHtml(item)}</div>`).join("");
}

function summarizeExcludedUsers(excludedUsers) {
  if (!excludedUsers?.length) return "0";
  const reasonCounts = excludedUsers.reduce((counts, user) => {
    counts.set(user.reason, (counts.get(user.reason) || 0) + 1);
    return counts;
  }, new Map());
  const summary = [...reasonCounts.entries()]
    .map(([reason, count]) => `${formatInteger(count)} ${reason}`)
    .join(", ");
  return `${formatInteger(excludedUsers.length)} (${summary})`;
}

function getRegisteredStudents(filters = state.filters.dashboard) {
  return state.derived.students.filter((student) => filters.college === "all" || student.collegeName === filters.college);
}

function getActiveStudents(activities) {
  return [...new Set(activities.map((activity) => activity.userId).filter(Boolean))];
}

function calculateActiveStudentRate(activeStudents, registeredStudents) {
  return registeredStudents ? (activeStudents / registeredStudents) * 100 : 0;
}

function calculateAverageDistancePerActiveStudent(activities, activeStudents) {
  return activeStudents ? totalDistance(activities) / activeStudents : 0;
}

function calculateChallengeCompletionRate(challenges) {
  const joined = challenges.reduce((sum, challenge) => sum + challenge.participantCount, 0);
  const completed = challenges.reduce((sum, challenge) => sum + challenge.completionCount, 0);
  return { joined, completed, rate: joined ? (completed / joined) * 100 : 0 };
}

function calculateStudentFitnessHealthScore(parts) {
  const components = [
    { value: parts.activeRate, weight: 50, available: parts.hasRegisteredStudents },
    { value: parts.challengeCompletionRate, weight: 30, available: parts.hasChallengeData },
    { value: parts.consistencyRate, weight: 20, available: parts.hasRegisteredStudents && parts.hasActivityData }
  ];

  // If a data source is unavailable, redistribute the score across available components.
  const available = components.filter((component) => component.available);
  const weightTotal = available.reduce((sum, component) => sum + component.weight, 0);
  const score = weightTotal
    ? available.reduce((sum, component) => sum + (Math.max(0, Math.min(100, component.value)) * component.weight), 0) / weightTotal
    : 0;

  return {
    score: Math.round(score),
    status: score >= 70 ? "Good" : score >= 45 ? "Moderate" : "Needs Attention"
  };
}

function groupActivitiesByMonth(activities) {
  const keys = state.derived.monthKeys;
  const bucket = new Map(keys.map((key) => [key, { key, label: formatMonthLabel(key), sessions: 0, distance: 0, activeStudents: new Set() }]));
  activities.forEach((activity) => {
    if (!bucket.has(activity.monthKey)) {
      bucket.set(activity.monthKey, { key: activity.monthKey, label: formatMonthLabel(activity.monthKey), sessions: 0, distance: 0, activeStudents: new Set() });
    }
    const row = bucket.get(activity.monthKey);
    row.sessions += 1;
    row.distance += activity.distanceKm;
    if (activity.userId) row.activeStudents.add(activity.userId);
  });
  return [...bucket.values()].sort((left, right) => left.key.localeCompare(right.key)).map((row) => ({ ...row, activeStudents: row.activeStudents.size }));
}

function groupStudentsByActivityLevel(students, activities) {
  const countsByUser = new Map();
  activities.forEach((activity) => countsByUser.set(activity.userId, (countsByUser.get(activity.userId) || 0) + 1));
  const rows = [
    { key: "inactive", label: "Inactive", count: 0 },
    { key: "light", label: "Light", count: 0 },
    { key: "moderate", label: "Moderate", count: 0 },
    { key: "active", label: "Active", count: 0 }
  ];
  students.forEach((student) => {
    const count = countsByUser.get(student.id) || 0;
    if (count === 0) rows[0].count += 1;
    else if (count <= 2) rows[1].count += 1;
    else if (count <= 6) rows[2].count += 1;
    else rows[3].count += 1;
  });
  return rows;
}

function groupParticipationByCollege(students, activities) {
  const byCollege = new Map();
  students.forEach((student) => {
    const key = student.collegeName || "Unknown";
    if (!byCollege.has(key)) {
      byCollege.set(key, { collegeName: key, registered: 0, activeIds: new Set(), totalDistance: 0, activities: 0 });
    }
    byCollege.get(key).registered += 1;
  });
  activities.forEach((activity) => {
    const key = activity.collegeName || "Unknown";
    if (!byCollege.has(key)) {
      byCollege.set(key, { collegeName: key, registered: 0, activeIds: new Set(), totalDistance: 0, activities: 0 });
    }
    const row = byCollege.get(key);
    if (activity.userId) row.activeIds.add(activity.userId);
    row.totalDistance += activity.distanceKm;
    row.activities += 1;
  });
  return [...byCollege.values()]
    .filter((row) => row.collegeName !== "Unknown" || byCollege.size === 1)
    .map((row) => ({
      ...row,
      activeStudents: row.activeIds.size,
      activeRate: row.registered ? (row.activeIds.size / row.registered) * 100 : 0,
      averageDistance: row.activeIds.size ? row.totalDistance / row.activeIds.size : 0,
      kmPerStudent: row.registered ? row.totalDistance / row.registered : 0
    }))
    .sort((left, right) => right.kmPerStudent - left.kmPerStudent || right.averageDistance - left.averageDistance || left.collegeName.localeCompare(right.collegeName));
}

function buildDayTimeHeatmap(activities) {
  const rows = [];
  DAY_LABELS.forEach((day) => TIME_BLOCKS.forEach((block) => rows.push({ day, block, count: 0 })));
  activities.forEach((activity) => {
    const day = DAY_LABELS[(activity.activityDate.getDay() + 6) % 7];
    const block = getTimeBlock(activity.activityDate.getHours());
    const row = rows.find((item) => item.day === day && item.block === block);
    if (row) row.count += 1;
  });
  return rows;
}

function buildDistanceDistribution(activities) {
  const rows = [
    { label: "0 to 1 km", count: 0, min: 0, max: 1 },
    { label: "1 to 3 km", count: 0, min: 1, max: 3 },
    { label: "3 to 5 km", count: 0, min: 3, max: 5 },
    { label: "5 to 10 km", count: 0, min: 5, max: 10 },
    { label: "10+ km", count: 0, min: 10, max: Infinity }
  ];
  activities.forEach((activity) => {
    const distance = numberOr(activity.distanceKm);
    const row = rows.find((item) => distance >= item.min && distance < item.max) || rows[rows.length - 1];
    row.count += 1;
  });
  return rows.map(({ label, count }) => ({ label, count }));
}

function buildMonthlyInsight(model) {
  const actions = [];
  if (model.activeRate < 35) actions.push({ icon: "campaign", text: "Launch a campus-wide starter challenge to reactivate inactive students." });
  if (model.challengeStats.joined > 0 && model.challengeStats.rate < 45) actions.push({ icon: "tune", text: "Use easier challenge goals or longer challenge windows to improve completion." });
  const eveningCount = model.heatmap.filter((row) => row.block === "Evening").reduce((sum, row) => sum + row.count, 0);
  const maxBlock = TIME_BLOCKS.map((block) => ({ block, count: model.heatmap.filter((row) => row.block === block).reduce((sum, row) => sum + row.count, 0) })).sort((left, right) => right.count - left.count)[0];
  if (maxBlock?.block === "Evening" || eveningCount > 0) actions.push({ icon: "schedule", text: "Schedule reminders and campaigns around evening activity windows." });
  const lowCollege = [...model.collegeRows].reverse().find((row) => row.registered > 0);
  if (lowCollege && lowCollege.kmPerStudent < 8) actions.push({ icon: "location_city", text: `Target ${lowCollege.collegeName} with college-level engagement because average distance per student is low.` });
  if (!actions.length) actions.push({ icon: "check_circle", text: "Maintain current programmes and continue monitoring participation trends." });

  const totalKm = formatDecimal(totalDistance(model.allPeriodActivities));
  const summary = `Active student rate is ${statusForRate(model.activeRate).toLowerCase()} this month at ${formatPercent(model.activeRate)}%. Students recorded ${totalKm} km, and challenge completion is ${formatPercent(model.challengeStats.rate)}%. ${actions[0].text}`;
  return { summary, actions };
}

function buildChallengeFunnel(model) {
  return [
    { label: "Registered Students", value: model.registeredStudents.length },
    { label: "Joined Challenge", value: model.challengeStats.joined },
    { label: "Active Participants", value: state.derived.challenges.reduce((sum, challenge) => sum + challenge.activeParticipantCount, 0) },
    { label: "Completed Challenge", value: model.challengeStats.completed }
  ];
}

function buildChallengeSummaryRows(challenges, activities) {
  return challenges.map((challenge) => {
    const totalDistance = numberOr(challenge.totalDistanceGenerated) || activities
      .filter((activity) => challenge.startDateObj && challenge.endDateObj && activity.activityDate >= challenge.startDateObj && activity.activityDate <= challenge.endDateObj)
      .reduce((sum, activity) => sum + activity.distanceKm, 0);
    return {
      title: challenge.title || "Untitled challenge",
      participants: challenge.participantCount,
      completionRate: challenge.completionRate,
      totalDistance,
      status: challenge.healthStatus
    };
  }).sort((left, right) => right.participants - left.participants);
}

function getActivitiesForPeriod(activities, period, filters) {
  return activities.filter((activity) => {
    if (period.start && activity.activityDate < period.start) return false;
    if (period.end && activity.activityDate > period.end) return false;
    return filterCollegeAndType(activity, filters);
  });
}

function filterCollegeAndType(activity, filters) {
  if (filters.college !== "all" && activity.collegeName !== filters.college) return false;
  if (filters.activityType !== "all" && activity.activityType !== filters.activityType) return false;
  return true;
}

function getChallengesForPeriod(challenges, period) {
  return challenges.filter((challenge) => {
    if (!period.start || !period.end) return true;
    if (challenge.endDateObj && challenge.endDateObj < period.start) return false;
    if (challenge.startDateObj && challenge.startDateObj > period.end) return false;
    return true;
  });
}

function getDashboardPeriod(filters) {
  const start = parseDateInput(filters.startDate);
  const end = parseDateInput(filters.endDate, true);
  if (start || end) {
    return { start, end, label: [filters.startDate || "Start", filters.endDate || "End"].join(" to ") };
  }
  return monthPeriod(filters.monthKey || state.meta.activityMonthKey || state.meta.currentMonthKey);
}

function monthPeriod(monthKey) {
  const match = String(monthKey || "").match(/^(\d{4})-(\d{2})$/);
  if (!match) return { start: null, end: null, label: "All available" };
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  return {
    start: new Date(year, month, 1, 0, 0, 0, 0),
    end: new Date(year, month + 1, 0, 23, 59, 59, 999),
    label: formatMonthLabel(monthKey)
  };
}

function parseDateInput(value, endOfDay = false) {
  if (!value) return null;
  const date = new Date(`${value}T${endOfDay ? "23:59:59" : "00:00:00"}`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function buildPaceDistribution(activities) {
  const rows = [
    { label: "<5 min/km", count: 0, min: 0, max: 5 },
    { label: "5 to 7", count: 0, min: 5, max: 7 },
    { label: "7 to 9", count: 0, min: 7, max: 9 },
    { label: "9 to 12", count: 0, min: 9, max: 12 },
    { label: "12+", count: 0, min: 12, max: Infinity }
  ];
  activities.forEach((activity) => {
    if (!activity.paceMinKm) return;
    const row = rows.find((item) => activity.paceMinKm >= item.min && activity.paceMinKm < item.max) || rows[rows.length - 1];
    row.count += 1;
  });
  return rows.map(({ label, count }) => ({ label, count }));
}

function handleReportExport(event) {
  event.preventDefault();
  const validationMessage = validateReportConfiguration();
  if (validationMessage) {
    setText("reportConfigMessage", validationMessage);
    renderReportPreview();
    return;
  }

  const button = $("exportReportBtn");
  const definition = REPORT_DEFINITIONS[state.filters.reports.reportType];
  const model = getConfiguredReportModel();
  if (button) button.disabled = true;
  setText("exportReportBtnLabel", state.filters.reports.format === "pdf" ? "Preparing PDF" : "Preparing CSV");
  renderReportPreview();

  if (state.filters.reports.format === "csv") {
    const rows = buildConfiguredReportRows(state.filters.reports.reportType, model);
    if (!rows.length) {
      setText("reportConfigMessage", "No data is available for this report configuration.");
    } else {
      const fileName = `unimove-${definition.fileSlug}-${toDateInputValue(new Date())}.csv`;
      downloadCsv(fileName, rows);
      setText("reportConfigMessage", `${definition.title} downloaded as CSV.`);
    }
    if (button) button.disabled = false;
    setText("exportReportBtnLabel", "Export Report");
    return;
  }

  setText("reportConfigMessage", "Print dialog opened. Choose Save as PDF to create the file.");
  printConfiguredReport(definition, button);
}

function buildConfiguredReportRows(reportType, model) {
  const period = formatReportPeriod(model.period);
  if (reportType === "college-participation") {
    return model.collegeRows.map((row) => ({
      Period: period,
      College: row.collegeName,
      "Registered Students": row.registered,
      "Active Students": row.activeStudents,
      "Active Rate Percent": round(row.activeRate),
      "Km per Registered Student": round(row.kmPerStudent),
      "Average Distance per Active Student Km": round(row.averageDistance),
      "Total Distance Km": round(row.totalDistance)
    }));
  }

  if (reportType === "challenge-performance") {
    return model.challengeRows.map((row) => ({
      Period: period,
      Challenge: row.title,
      Participants: row.participants,
      "Completion Rate Percent": round(row.completionRate),
      "Total Distance Km": round(row.totalDistance),
      Status: row.status
    }));
  }

  if (reportType === "activity-data-quality") {
    return model.allPeriodActivities.map((activity) => {
      const issues = getActivityQualityIssues(activity).map((issue) => issue.label);
      return {
        "Record ID": activity.id || "",
        Date: formatDateTime(activity.activityDate),
        Student: activity.userName,
        College: activity.collegeName,
        "Activity Type": activity.activityType,
        "Distance Km": round(activity.distanceKm),
        Duration: formatDuration(activity.durationSec),
        "Pace Min per Km": activity.paceMinKm ? round(activity.paceMinKm) : "",
        "GPS Status": activity.gpsStatus,
        "Quality Issues": issues.join("; ") || "None"
      };
    });
  }

  return [{
    Period: period,
    "Registered Students": model.registeredStudents.length,
    "Active Students": model.activeStudentIds.length,
    "Inactive Students": model.inactiveStudents,
    "Active Rate Percent": round(model.activeRate),
    "Activity Records": model.allPeriodActivities.length,
    "Total Distance Km": round(totalDistance(model.allPeriodActivities)),
    "Average Distance per Active Student Km": round(model.averageDistance),
    "Challenge Completion Rate Percent": round(model.challengeStats.rate),
    "Fitness Health Score": model.health.score,
    "Recommended Action": buildMonthlyInsight(model).actions[0]?.text || "Continue monitoring programme participation."
  }];
}

function printConfiguredReport(definition, button) {
  const previousTitle = document.title;
  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    document.body.classList.remove("printing-report");
    document.title = previousTitle;
    if (button) button.disabled = false;
    setText("exportReportBtnLabel", "Export Report");
  };

  document.title = `unimove-${definition.fileSlug}-${toDateInputValue(new Date())}`;
  document.body.classList.add("printing-report");
  window.addEventListener("afterprint", cleanup, { once: true });

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      try {
        window.print();
      } catch (error) {
        console.error("Unable to open print dialog:", error);
        setText("reportConfigMessage", "The print dialog could not be opened. Please try again.");
      } finally {
        window.setTimeout(cleanup, 250);
      }
    });
  });
}

async function handleLogout() {
  if (!auth) return;
  await signOut(auth);
  window.location.replace("login.html");
}

async function fetchCollection(path) {
  try {
    return await readCollectionOrThrow(path);
  } catch (error) {
    console.warn(`Failed to fetch ${path}:`, error);
    return [];
  }
}

async function fetchMergedSources(label, sources) {
  const settled = await Promise.allSettled(sources.map((source) => source.kind === "group" ? readCollectionGroupOrThrow(source.path) : readCollectionOrThrow(source.path)));
  const rows = [];
  const warnings = [];
  settled.forEach((result, index) => {
    const source = sources[index];
    const sourceLabel = source.kind === "group" ? `collection group ${source.path}` : source.path;
    if (result.status === "fulfilled") rows.push(...result.value);
    else warnings.push(`${label}: ${sourceLabel} unavailable`);
  });
  if (!rows.length) warnings.push(`${label}: no matching documents found`);
  return { rows: dedupeRowsByPath(rows), warnings };
}

async function readCollectionOrThrow(path) {
  const snapshot = await getDocs(collection(db, path));
  return snapshotToArray(snapshot);
}

async function readCollectionGroupOrThrow(name) {
  const snapshot = await getDocs(collectionGroup(db, name));
  return snapshotToArray(snapshot);
}

function snapshotToArray(snapshot) {
  const rows = [];
  snapshot.forEach((docSnap) => rows.push({ id: docSnap.id, ...docSnap.data(), _path: docSnap.ref.path }));
  return rows;
}

function dedupeRowsByPath(rows) {
  const seen = new Set();
  return rows.filter((row) => {
    const key = row._path || `${row.id}:${row.userId || ""}:${row.challengeId || ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizeSessionRow(row) {
  return {
    ...row,
    userId: row.userId || row.uid || findSegmentAfter(row._path, "users"),
    userName: row.userName || row.name || row.userDisplayName || "",
    distance: numberOr(row.distance || row.distanceKm || row.totalDistanceKm),
    timestamp: row.timestamp || row.createdAt || row.startTime || row.startedAt || row.endTime || row.endedAt || row.date || row.sessionDate || null
  };
}

function normalizeChallengeProgressRow(row) {
  return {
    ...row,
    userId: row.userId || row.uid || findSegmentAfter(row._path, "users"),
    challengeId: row.challengeId || findSegmentAfter(row._path, "challenges") || pathSegment(row._path, 3)
  };
}

function normalizeParticipantRow(row) {
  return {
    ...row,
    challengeId: row.challengeId || findSegmentAfter(row._path, "challenges") || pathSegment(row._path, 1),
    userId: row.userId || row.uid || findSegmentAfter(row._path, "participants") || findSegmentAfter(row._path, "users")
  };
}

function normalizeActivityType(value) {
  const text = String(value || "Run").replace(/[_-]+/g, " ").trim();
  return titleCase(text || "Run");
}

function normalizeStatus(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizeCollegeLabel(value) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim();
}

function resolveCollegeName(user, sessions = []) {
  const direct = normalizeCollegeLabel(user.college || user.collegeName || user.college_name || user.faculty || user.facultyName || user.school || user.campusCollege);
  if (direct) return direct;
  for (const session of sessions) {
    const fromSession = normalizeCollegeLabel(session.college || session.collegeName || session.faculty || session.school);
    if (fromSession) return fromSession;
  }
  return "Unknown";
}

function resolveGpsStatus(session) {
  const rawStatus = String(session.gpsStatus || session.locationStatus || session.accuracyStatus || "").toLowerCase();
  const accuracy = numberOrNull(session.gpsAccuracy ?? session.locationAccuracy ?? session.accuracy);
  if (rawStatus.includes("poor") || rawStatus.includes("weak") || rawStatus.includes("issue") || rawStatus.includes("bad")) return "GPS Issue";
  if (Number.isFinite(accuracy)) return accuracy > 50 ? "GPS Issue" : "Good";
  return "Not provided";
}

function isCompletedProgress(row) {
  return String(row.status || "").toUpperCase() === "COMPLETED" || Boolean(row.completedAt);
}

function deriveChallengeStatus(challenge) {
  const now = new Date();
  const start = toDate(challenge.startDate);
  const end = toDate(challenge.endDate);
  if (start && start > now) return "upcoming";
  if (challenge.isActive !== false && (!end || end >= now)) return "active";
  return "ended";
}

function challengePerformanceStatus(rate, participants) {
  if (!participants) return "Needs Attention";
  if (rate >= 70) return "Good";
  if (rate >= 40) return "Moderate";
  return "Needs Attention";
}

function statusForRate(rate) {
  if (rate >= 65) return "Good";
  if (rate >= 35) return "Moderate";
  return "Needs Attention";
}

function getTimeBlock(hour) {
  if (hour >= 5 && hour < 12) return "Morning";
  if (hour >= 12 && hour < 17) return "Afternoon";
  if (hour >= 17 && hour < 21) return "Evening";
  return "Night";
}

function isWithinRange(date, rangeValue) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return false;
  if (rangeValue === "all") return true;
  const days = Number.parseInt(rangeValue, 10);
  return Number.isFinite(days) ? differenceInDays(date, new Date()) <= days : true;
}

function isRecentlyActive(date, days) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return false;
  return differenceInDays(date, new Date()) <= days;
}

function differenceInDays(from, to) {
  return Math.floor((to.getTime() - from.getTime()) / 86400000);
}

function totalDistance(activities) {
  return activities.reduce((sum, activity) => sum + numberOr(activity.distanceKm), 0);
}

function detectDistanceScale(values, threshold = 100) {
  const clean = values.filter((value) => Number.isFinite(value) && value > 0).sort((left, right) => left - right);
  if (!clean.length) return 1;
  const median = clean[Math.floor(clean.length / 2)];
  return median > threshold ? 1000 : 1;
}

function normalizeDistance(value, scale) {
  return Number.isFinite(value) ? value / (scale || 1) : 0;
}

function resolveSessionDurationSeconds(session) {
  const secondValue = firstFinite(numberOrNull(session.durationSec), numberOrNull(session.elapsedTimeSec), numberOrNull(session.totalDurationSec), numberOrNull(session.movingTimeSec), numberOrNull(session.timeSec), numberOrNull(session.runTimeSec));
  if (Number.isFinite(secondValue) && secondValue > 0) return Math.round(secondValue);
  const millisecondValue = firstFinite(numberOrNull(session.durationMs), numberOrNull(session.elapsedTimeMs), numberOrNull(session.movingTimeMs), numberOrNull(session.timeMs));
  if (Number.isFinite(millisecondValue) && millisecondValue > 0) return Math.round(millisecondValue / 1000);
  const minuteValue = firstFinite(numberOrNull(session.durationMinutes), numberOrNull(session.durationMins), numberOrNull(session.durationMin), numberOrNull(session.elapsedMinutes));
  if (Number.isFinite(minuteValue) && minuteValue > 0) return Math.round(minuteValue * 60);
  return parseDurationSeconds(session.duration ?? session.elapsedTime ?? session.movingTime ?? session.time ?? session.runTime);
}

function parseDurationSeconds(value) {
  if (value == null || value === "") return 0;
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value <= 0) return 0;
    return value > 86400 * 10 ? Math.round(value / 1000) : Math.round(value);
  }
  const text = String(value).trim();
  if (!text) return 0;
  if (/^\d+(\.\d+)?$/.test(text)) return parseDurationSeconds(Number(text));
  const hhmmss = text.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (hhmmss) return (Number(hhmmss[1] || 0) * 3600) + (Number(hhmmss[2] || 0) * 60) + Number(hhmmss[3] || 0);
  const iso = text.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (iso) return (Number(iso[1] || 0) * 3600) + (Number(iso[2] || 0) * 60) + Number(iso[3] || 0);
  return 0;
}

function normalizePace(session, distanceKm, durationSec) {
  const direct = firstFinite(
    numberOrNull(session.avgPace),
    numberOrNull(session.pace),
    numberOrNull(session.avgPaceMinPerKm),
    numberOrNull(session.averagePace),
    numberOrNull(session.paceMinKm),
    secondsPerKmToMinutes(numberOrNull(session.avgPaceSecondsPerKm)),
    secondsPerKmToMinutes(numberOrNull(session.paceSecPerKm)),
    speedToPace(numberOrNull(session.avgSpeedKmh)),
    speedToPace(numberOrNull(session.speedKmh)),
    metersPerSecondToPace(numberOrNull(session.avgSpeed)),
    metersPerSecondToPace(numberOrNull(session.speed))
  );
  if (Number.isFinite(direct) && direct > 0) return direct;
  return durationSec > 0 && distanceKm > 0 ? durationSec / 60 / distanceKm : 0;
}

function secondsPerKmToMinutes(value) {
  return Number.isFinite(value) && value > 0 ? value / 60 : null;
}

function speedToPace(speedKmh) {
  return Number.isFinite(speedKmh) && speedKmh > 0 ? 60 / speedKmh : null;
}

function metersPerSecondToPace(speedMs) {
  return Number.isFinite(speedMs) && speedMs > 0 ? 1000 / (speedMs * 60) : null;
}

function firstFinite(...values) {
  return values.find((value) => Number.isFinite(value));
}

function groupBy(rows, key) {
  const map = new Map();
  rows.forEach((row) => {
    const bucket = map.get(row[key]) || [];
    bucket.push(row);
    map.set(row[key], bucket);
  });
  return map;
}

function pathParts(path) {
  return String(path || "").split("/").filter(Boolean);
}

function pathSegment(path, index) {
  return pathParts(path)[index] || "";
}

function findSegmentAfter(path, segment) {
  const parts = pathParts(path);
  const index = parts.indexOf(segment);
  return index >= 0 ? parts[index + 1] || "" : "";
}

function toDate(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value.toDate === "function") return value.toDate();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function getMonthKey(dateInput) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput || Date.now());
  if (Number.isNaN(date.getTime())) return "Unknown";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function getWeekKey(dateInput) {
  const date = dateInput instanceof Date ? new Date(dateInput) : new Date(dateInput || Date.now());
  if (Number.isNaN(date.getTime())) return "Unknown";
  const utcDate = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNumber = utcDate.getUTCDay() || 7;
  utcDate.setUTCDate(utcDate.getUTCDate() + 4 - dayNumber);
  const yearStart = new Date(Date.UTC(utcDate.getUTCFullYear(), 0, 1));
  const weekNumber = Math.ceil((((utcDate - yearStart) / 86400000) + 1) / 7);
  return `${utcDate.getUTCFullYear()}-W${String(weekNumber).padStart(2, "0")}`;
}

function formatMonthLabel(monthKey) {
  const match = String(monthKey || "").match(/^(\d{4})-(\d{2})$/);
  if (!match) return monthKey || "N/A";
  return new Date(Number(match[1]), Number(match[2]) - 1, 1).toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

function populateSelect(select, options, selectedValue) {
  if (!select) return;
  select.innerHTML = options.map(([value, label]) => `<option value="${escapeHtml(String(value))}">${escapeHtml(label)}</option>`).join("");
  if (selectedValue && options.some(([value]) => value === selectedValue)) select.value = selectedValue;
  else if (options.length) select.value = options[0][0];
}

function upsertChart(id, config) {
  const canvas = $(id);
  if (!canvas || !window.Chart) return;
  if (state.charts[id]) state.charts[id].destroy();
  state.charts[id] = new Chart(canvas, config);
}

function chartTooltip() {
  return { displayColors: true };
}

function standardBarOptions() {
  return {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { display: false }, tooltip: chartTooltip() },
    scales: {
      x: { grid: { display: false }, ticks: { color: "#475569", font: { weight: 600 } } },
      y: { beginAtZero: true, grid: { color: "#e5edf7" }, ticks: { color: "#64748b" } }
    }
  };
}

function horizontalBarOptions() {
  return {
    ...standardBarOptions(),
    indexAxis: "y",
    scales: {
      x: { beginAtZero: true, grid: { color: "#e5edf7" }, ticks: { color: "#64748b" } },
      y: { grid: { display: false }, ticks: { color: "#334155", font: { weight: 600 } } }
    }
  };
}

function distanceTrendOptions() {
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        displayColors: false,
        callbacks: { label: (context) => `${formatDecimal(context.raw)} km` }
      }
    },
    scales: {
      x: {
        grid: { display: false },
        border: { display: false },
        ticks: { color: "#64748b", maxRotation: 0, autoSkip: true, maxTicksLimit: 6 }
      },
      y: {
        beginAtZero: true,
        grid: { color: "rgba(148, 163, 184, 0.18)" },
        border: { display: false },
        ticks: {
          color: "#64748b",
          maxTicksLimit: 5,
          callback: (value) => `${new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value)} km`
        }
      }
    }
  };
}

function showStartupError(message) {
  document.body.classList.remove("auth-pending");
  document.body.innerHTML = `
    <main class="startup-screen">
      <section class="startup-card">
        <h1>Dashboard failed to start</h1>
        <p>${escapeHtml(message)}</p>
        <button id="retryStartupBtn" class="primary-btn" type="button">Retry</button>
      </section>
    </main>
  `;
  $("retryStartupBtn")?.addEventListener("click", () => window.location.reload());
}

function setSystemStatus(kind, detail) {
  const dot = $("systemStatusDot");
  if (dot) dot.className = `status-dot ${kind}`;
  setText("systemStatusText", kind === "online" ? "Live" : kind === "syncing" ? "Syncing" : "Issue");
  setText("systemStatusDetail", detail);
}

function downloadCsv(fileName, rows) {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const lines = [headers.join(",")].concat(rows.map((row) => headers.map((header) => csvEscape(row[header])).join(",")));
  const blob = new Blob(["\uFEFF", lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function csvEscape(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function renderStatusPill(status) {
  const normalized = String(status || "unknown").trim().toLowerCase().replace(/\s+/g, "-");
  return `<span class="status-pill ${escapeHtml(normalized)}">${escapeHtml(titleCase(String(status || "Unknown")))}</span>`;
}

function setText(id, value) {
  const element = $(id);
  if (element) element.textContent = value;
}

function numberOr(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function numberOrNull(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function integerOr(value, fallback = 0) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function round(value) {
  return Math.round(numberOr(value) * 100) / 100;
}

function formatInteger(value) {
  return new Intl.NumberFormat("en-US").format(Math.round(numberOr(value)));
}

function formatDecimal(value) {
  return new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(numberOr(value));
}

function formatPercent(value) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(numberOr(value));
}

function formatDateTime(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "N/A";
  return date.toLocaleDateString("en-MY", { year: "numeric", month: "short", day: "numeric" });
}

function formatDuration(seconds) {
  const totalSeconds = Math.max(0, Math.round(numberOr(seconds)));
  if (!totalSeconds) return "0 min";
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  return hours ? `${hours}h ${minutes}m` : `${minutes} min`;
}

function getInitials(value) {
  return String(value || "U").split(/\s+|@/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "U";
}

function titleCase(value) {
  return String(value || "").replace(/[-_]+/g, " ").replace(/\w\S*/g, (part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase());
}

function truncate(value, maxLength) {
  const text = String(value || "");
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}...` : text;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#039;"
  }[char]));
}

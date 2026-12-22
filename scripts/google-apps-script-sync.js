/**
 * CLINICAL ADVISOR PILOT -> SUPABASE REAL-TIME AUTOMATION
 * 
 * Updated for Task 1, 5, 6, 7 & 8:
 * - Real future-date guard in Asia/Kolkata timezone (skips only if isoDate > 1 day after today)
 * - Removes hardcoded month 10 / year 2026 check
 * - Automatic year inference (uses current year, or previous year if > 1 day in future)
 * - Tab-specific date_format configuration (Kritika = mm/dd, all others = dd/mm)
 * - Stable IDs: <physio>_<last 10 digits of phone>_<isoDate> with counter (_2) for duplicates
 * - Supports Script Properties for SUPABASE_SERVICE_KEY (PropertiesService.getScriptProperties())
 */

function getSupabaseConfig() {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty("SUPABASE_URL") || "https://bkifvxbtisntaewelsng.supabase.co";
  var key = props.getProperty("SUPABASE_SERVICE_KEY");
  if (!key) {
    throw new Error("SUPABASE_SERVICE_KEY is missing from Script Properties. Please configure it in Apps Script Settings -> Script Properties.");
  }
  return { url: url, key: key };
}

const TAB_PHYSIO_MAPPING = {
  // Legacy "Daily Tracker - *" tab names
  "Daily Tracker - Gursheen": { physio_name: "Gursheen", physio_id: "3910311c-199a-404d-9019-e522dafbf933", full_name: "Dr. Gursheen Kaur", date_format: "dd/mm" },
  "Daily Tracker - Dipti": { physio_name: "Dipti", physio_id: "f6b905a4-0c6f-40fb-8556-3c8ce718d59d", full_name: "Dr. Dipti Mestry", date_format: "dd/mm" },
  "Daily Tracker - Aishwarya": { physio_name: "Aishwarya", physio_id: "272e746c-eff9-4900-a846-d0f668ef628f", full_name: "Dr. Aishwarya Panchal", date_format: "dd/mm" },
  "Daily Tracker - Rutuja": { physio_name: "Rutuja", physio_id: "73088240-d78a-4010-9dbb-b1ae57754fd4", full_name: "Dr. Rutuja Tulaskar", date_format: "dd/mm" },
  "Daily Tracker - Pooja": { physio_name: "Pooja", physio_id: "416c3316-2885-4268-b4b0-544b2b3dc69c", full_name: "Dr. Pooja Seema", date_format: "dd/mm" },
  "Daily Tracker - Kritika": { physio_name: "Kritika", physio_id: "c64339d0-eb42-4fd7-9f2b-c4752e4634f8", full_name: "Dr. Kritika Gawand", date_format: "mm/dd" },
  "Daily Tracker - Hritika": { physio_name: "Hritika", physio_id: "df3cf918-2e16-4be4-af83-57d17501b646", full_name: "Dr. Hritika Chavan", date_format: "dd/mm" },

  // "Clinical Advisor Log" short tab names (Mumbai + Gurgaon)
  "Gursheen": { physio_name: "Gursheen", physio_id: "3910311c-199a-404d-9019-e522dafbf933", full_name: "Dr. Gursheen Kaur", date_format: "dd/mm" },
  "Deepti": { physio_name: "Dipti", physio_id: "f6b905a4-0c6f-40fb-8556-3c8ce718d59d", full_name: "Dr. Dipti Mestry", date_format: "dd/mm" },
  "Aishwarya": { physio_name: "Aishwarya", physio_id: "272e746c-eff9-4900-a846-d0f668ef628f", full_name: "Dr. Aishwarya Panchal", date_format: "dd/mm" },
  "Rutuja": { physio_name: "Rutuja", physio_id: "73088240-d78a-4010-9dbb-b1ae57754fd4", full_name: "Dr. Rutuja Tulaskar", date_format: "dd/mm" },
  "Pooja": { physio_name: "Pooja", physio_id: "416c3316-2885-4268-b4b0-544b2b3dc69c", full_name: "Dr. Pooja Seema", date_format: "dd/mm" },
  "Kritika": { physio_name: "Kritika", physio_id: "c64339d0-eb42-4fd7-9f2b-c4752e4634f8", full_name: "Dr. Kritika Gawand", date_format: "mm/dd" },
  "Hritika": { physio_name: "Hritika", physio_id: "df3cf918-2e16-4be4-af83-57d17501b646", full_name: "Dr. Hritika Chavan", date_format: "dd/mm" },
  "Sneha": { physio_name: "Sneha", physio_id: "1679e872-8753-4eec-bb17-6ce0dcc54739", full_name: "Dr. Sneha Sharma", date_format: "dd/mm" },
  "Komal": { physio_name: "Komal", physio_id: "8e00cbd8-cf14-49f9-bcd6-6330eb5aacb5", full_name: "Dr. Komal Kumari", date_format: "dd/mm" },
  "Saanvi": { physio_name: "Saanvi", physio_id: "879b551d-6248-45d1-b483-318fd7d97d1f", full_name: "Dr. Saanvi Saini", date_format: "dd/mm" },
  "Shubhanka": { physio_name: "Shubhanka", physio_id: "50401503-b979-4231-a4c7-132bea152a11", full_name: "Dr. Shubhanka Dutta", date_format: "dd/mm" }
};

const IGNORED_NON_DATES = [
  'start', 'mid', 'end', 'cc', 'no cc', '..', '...', 'physio',
  'dates', 'date', 'lbp', 'na', 'n/a', '', 'yes', 'no'
];

/**
 * Parses date with future-date guard in Asia/Kolkata timezone.
 */
function parseStandardDateWithGuard(rawDate, physioName, dateFormat) {
  if (!rawDate) return null;
  var cleanStr = String(rawDate).trim().replace(/\\/g, '/');
  if (IGNORED_NON_DATES.indexOf(cleanStr.toLowerCase()) !== -1) return null;

  var today = new Date();
  var kolkataDateStr = Utilities.formatDate(today, "Asia/Kolkata", "yyyy-MM-dd");
  var tParts = kolkataDateStr.split('-');
  var tYear = parseInt(tParts[0], 10);

  // Tomorrow's date string in Asia/Kolkata
  var tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
  var maxAllowedIso = Utilities.formatDate(tomorrow, "Asia/Kolkata", "yyyy-MM-dd");

  // Support DD-MMM-YYYY / DD-MMM-YY (e.g., 07-Dec-2026)
  var MONTH_MAP = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  var mmmMatch = cleanStr.match(/^(\d{1,2})[\s\-\/]([A-Za-z]{3,})[\s\-\/]?(\d{2,4})?$/);
  if (mmmMatch) {
    var dNum = parseInt(mmmMatch[1], 10);
    var mNum = MONTH_MAP[mmmMatch[2].slice(0, 3).toLowerCase()];
    if (mNum && dNum >= 1 && dNum <= 31) {
      var yNum = mmmMatch[3] ? parseInt(mmmMatch[3], 10) : tYear;
      if (yNum < 100) yNum += 2000;
      var mmmIso = yNum + "-" + (mNum < 10 ? "0" + mNum : mNum) + "-" + (dNum < 10 ? "0" + dNum : dNum);
      if (mmmIso <= maxAllowedIso) return mmmIso;
      return null;
    }
  }

  var slashParts = cleanStr.split(/[\/\-\.]/);
  if (slashParts.length >= 2) {
    var p1 = parseInt(slashParts[0], 10);
    var p2 = parseInt(slashParts[1], 10);
    if (isNaN(p1) || isNaN(p2)) return null;

    var isMmDd = (dateFormat === 'mm/dd') || (String(physioName).toLowerCase().indexOf('kritika') !== -1);
    var m = isMmDd ? p1 : p2;
    var d = isMmDd ? p2 : p1;

    if (m < 1 || m > 12 || d < 1 || d > 31) return null;

    var year;
    if (slashParts.length >= 3) {
      var p3 = parseInt(slashParts[2], 10);
      year = p3 < 100 ? 2000 + p3 : p3;
    } else {
      year = tYear;
      var candidateIso = year + "-" + (m < 10 ? "0" + m : m) + "-" + (d < 10 ? "0" + d : d);
      if (candidateIso > maxAllowedIso) {
        year = tYear - 1;
      }
    }

    var isoDate = year + "-" + (m < 10 ? "0" + m : m) + "-" + (d < 10 ? "0" + d : d);
    if (isoDate > maxAllowedIso) {
      return null; // Skip future dates
    }
    return isoDate;
  }

  return null;
}

function cleanCustomerPhone(raw) {
  if (!raw) return "";
  var digits = String(raw).replace(/\D/g, "");
  if (digits.indexOf("91") === 0 && digits.length === 12) {
    digits = digits.substring(2);
  } else if (digits.indexOf("0") === 0 && digits.length === 11) {
    digits = digits.substring(1);
  }
  return digits.length >= 7 ? digits.slice(-10) : "";
}

function syncAllPhysioTabs() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var taskMap = {};
  var phoneDateCounts = {};
  var totalRowsSynced = 0;
  var totalRowsSkipped = 0;

  for (var tabName in TAB_PHYSIO_MAPPING) {
    var config = TAB_PHYSIO_MAPPING[tabName];
    var sheet = ss.getSheetByName(tabName);
    if (!sheet) continue;

    var values = sheet.getDataRange().getDisplayValues();
    if (values.length < 2) continue;

    var headers = values[0].map(function (h) { return String(h || "").trim().toLowerCase(); });

    var dateIdx = headers.findIndex(function (h) { return h.indexOf("date") !== -1; });
    var nameIdx = headers.findIndex(function (h) { return h === "customer name" || h === "name"; });
    var phoneIdx = headers.findIndex(function (h) { return h.indexOf("number") !== -1 || h.indexOf("phone") !== -1; });
    var painIdx = headers.findIndex(function (h) { return h.indexOf("concern") !== -1 || h.indexOf("painpoint") !== -1; });
    var categoryIdx = headers.findIndex(function (h) { return h.indexOf("category") !== -1; });
    var pitchedIdx = headers.findIndex(function (h) { return h.indexOf("pitched") !== -1; });
    var doneIdx = headers.findIndex(function (h) { return h.indexOf("session done") !== -1; });
    var timingIdx = headers.findIndex(function (h) { return h.indexOf("when was the session") !== -1; });
    var reasonIdx = headers.findIndex(function (h) { return h.indexOf("reason") !== -1; });
    var durationIdx = headers.findIndex(function (h) { return h.indexOf("duration") !== -1; });
    var productIdx = headers.findIndex(function (h) { return h.indexOf("product suggested") !== -1; });
    var commentsIdx = headers.findIndex(function (h) { return h.indexOf("comment") !== -1; });
    var whatsappIdx = headers.findIndex(function (h) { return h.indexOf("whatsapp") !== -1; });

    var lastSeenDate = "";
    if (dateIdx >= 0) {
      var headerDateMatch = headers[dateIdx].match(/(\d+[\/\-]\d+)/);
      if (headerDateMatch) {
        lastSeenDate = headerDateMatch[1];
      }
    }

    var tabSynced = 0;
    var tabSkipped = 0;

    for (var r = 1; r < values.length; r++) {
      var row = values[r];

      var rawDate = dateIdx >= 0 ? String(row[dateIdx] || "").trim().replace(/\\/g, '/') : "";
      if (rawDate && IGNORED_NON_DATES.indexOf(rawDate.toLowerCase()) === -1) {
        if (/\d+[\/\-\.]\d+|\d{1,2}[\s\-\/][A-Za-z]{3,}/.test(rawDate)) {
          lastSeenDate = rawDate;
        }
      }

      var custName = nameIdx >= 0 ? String(row[nameIdx] || "").trim() : "";
      var rawPhone = phoneIdx >= 0 ? String(row[phoneIdx] || "") : "";
      var cleanPhone = cleanCustomerPhone(rawPhone);

      if (!custName && !cleanPhone) {
        tabSkipped++;
        continue;
      }

      var isoDate = parseStandardDateWithGuard(lastSeenDate, config.physio_name, config.date_format);
      if (!isoDate) {
        tabSkipped++;
        continue;
      }

      var identifier = cleanPhone || custName.toLowerCase().replace(/[^a-z0-9]/g, "_");
      var baseKey = config.physio_name + "_" + identifier + "_" + isoDate;
      var count = phoneDateCounts[baseKey] || 0;
      phoneDateCounts[baseKey] = count + 1;
      var taskId = count === 0 ? baseKey : (baseKey + "_" + (count + 1));

      var rawWhatsapp = whatsappIdx >= 0 ? String(row[whatsappIdx] || "").trim() : "";
      var isWhatsappSent = /yes/i.test(rawWhatsapp);

      var record = {
        id: taskId,
        physio_name: config.physio_name,
        physio_id: config.physio_id,
        customer_name: custName || "Unknown",
        customer_phone: cleanPhone || rawPhone,
        consult_date: isoDate,
        pain_point: painIdx >= 0 ? String(row[painIdx] || "").trim() : "",
        primary_category: categoryIdx >= 0 ? String(row[categoryIdx] || "").trim() : "",
        physio_pitched: pitchedIdx >= 0 ? String(row[pitchedIdx] || "").trim() : "",
        session_done: doneIdx >= 0 ? String(row[doneIdx] || "").trim() : "",
        session_timing: timingIdx >= 0 ? String(row[timingIdx] || "").trim() : "",
        reason_not_done: reasonIdx >= 0 ? String(row[reasonIdx] || "").trim() : "",
        duration: durationIdx >= 0 ? String(row[durationIdx] || "").trim() : "",
        product_suggested: productIdx >= 0 ? String(row[productIdx] || "").trim() : "",
        comments: commentsIdx >= 0 ? String(row[commentsIdx] || "").trim() : "",
        updated_at: new Date().toISOString()
      };
      if (isWhatsappSent) {
        record.whatsapp_sent_at = isoDate + "T12:00:00.000Z";
      }
      taskMap[taskId] = record;
      tabSynced++;
    }
    totalRowsSynced += tabSynced;
    totalRowsSkipped += tabSkipped;
    Logger.log(tabName + ": Synced " + tabSynced + " rows, Skipped " + tabSkipped + " rows.");
  }

  var allRecords = Object.keys(taskMap).map(function (k) { return taskMap[k]; });
  var recordsWithWhatsapp = allRecords.filter(function (r) { return Boolean(r.whatsapp_sent_at); });
  var recordsWithoutWhatsapp = allRecords.filter(function (r) { return !r.whatsapp_sent_at; });
  Logger.log("Total unique records ready to push: " + allRecords.length + " (with WA: " + recordsWithWhatsapp.length + ", without WA: " + recordsWithoutWhatsapp.length + ")");

  var BATCH_SIZE = 200;
  for (var i = 0; i < recordsWithWhatsapp.length; i += BATCH_SIZE) {
    sendBatchToSupabase(recordsWithWhatsapp.slice(i, i + BATCH_SIZE));
  }
  for (var j = 0; j < recordsWithoutWhatsapp.length; j += BATCH_SIZE) {
    sendBatchToSupabase(recordsWithoutWhatsapp.slice(j, j + BATCH_SIZE));
  }

  Logger.log("Supabase Sync Complete! Total Synced: " + totalRowsSynced + ", Total Skipped: " + totalRowsSkipped);
}

function sendBatchToSupabase(chunk) {
  var config = getSupabaseConfig();
  var endpoint = config.url + "/rest/v1/tracker_tasks?on_conflict=id";
  var options = {
    method: "post",
    contentType: "application/json",
    headers: {
      "apikey": config.key,
      "Authorization": "Bearer " + config.key,
      "Prefer": "resolution=merge-duplicates"
    },
    payload: JSON.stringify(chunk),
    muteHttpExceptions: true
  };

  try {
    var res = UrlFetchApp.fetch(endpoint, options);
    if (res.getResponseCode() >= 400) {
      Logger.log("Supabase error (" + res.getResponseCode() + "): " + res.getContentText());
    }
  } catch (err) {
    Logger.log("Fetch error: " + err.toString());
  }
}

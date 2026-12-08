import { envVar, PRODUCT_NAME } from "./brand.js";
import type { CoverageFragment, SkippedCheck } from "./coverage.js";
import type { Deps } from "./deps.js";
import { fetchLimited, parseJson } from "./http.js";
import { asArray, asBool, asNumber, asRecord, asString } from "./text.js";
import type { EvidenceItem } from "./types.js";

type IntelStep = { ok: true } | { ok: false; reason: string };

export async function lookupIntel(url: string, deps: Deps): Promise<{ evidence: EvidenceItem[]; notes: string[]; coverage: CoverageFragment }> {
  const disableIntel = envVar("DISABLE_INTEL");
  if (deps.env[disableIntel] === "1") {
    const reason = `Threat-intel lookups disabled (${disableIntel}=1).`;
    return {
      evidence: [],
      notes: [reason],
      coverage: { attempted: ["intel"], completed: [], skipped: [{ id: "intel", reason, required: false }] },
    };
  }
  const virusTotal = deps.env.VIRUSTOTAL_API_KEY || deps.env.VT_API_KEY;
  const urlscan = deps.env.URLSCAN_API_KEY;
  const webRisk = deps.env.GOOGLE_WEB_RISK_API_KEY || deps.env.WEBRISK_API_KEY;
  if (!virusTotal && !urlscan && !webRisk) {
    return {
      evidence: [],
      notes: ["Threat-intel lookups skipped (set VIRUSTOTAL_API_KEY, URLSCAN_API_KEY, and/or GOOGLE_WEB_RISK_API_KEY)."],
      coverage: { attempted: [], completed: [], skipped: [] },
    };
  }
  const evidence: EvidenceItem[] = [];
  const notes: string[] = [];
  const attempted: string[] = [];
  const completed: string[] = [];
  const skipped: SkippedCheck[] = [];
  const track = async (id: string, key: string | undefined, missing: string, run: () => Promise<IntelStep>): Promise<void> => {
    attempted.push(id);
    if (!key) {
      notes.push(missing);
      skipped.push({ id, reason: missing, required: false });
      return;
    }
    const step = await run();
    if (step.ok) completed.push(id);
    else skipped.push({ id, reason: step.reason, required: true });
  };
  await track("intel.virustotal", virusTotal, "VirusTotal skipped (no VIRUSTOTAL_API_KEY).", () => virusTotalLookup(url, virusTotal ?? "", deps, evidence, notes));
  await track("intel.webrisk", webRisk, "Google Web Risk skipped (no GOOGLE_WEB_RISK_API_KEY).", () => webRiskLookup(url, webRisk ?? "", deps, evidence, notes));
  await track("intel.urlscan", urlscan, "URLScan skipped (no URLSCAN_API_KEY).", () => urlscanLookup(url, urlscan ?? "", deps, evidence, notes));
  return { evidence, notes, coverage: { attempted, completed, skipped } };
}

async function virusTotalLookup(url: string, key: string, deps: Deps, evidence: EvidenceItem[], notes: string[]): Promise<IntelStep> {
  const id = Buffer.from(url, "utf8").toString("base64url");
  try {
    const response = await fetchLimited(`https://www.virustotal.com/api/v3/urls/${id}`, deps, { headers: { "x-apikey": key, accept: "application/json" } });
    if (response.status === 404) {
      notes.push("VirusTotal has no report for this URL.");
      return { ok: true };
    }
    if (response.status !== 200) {
      const reason = `VirusTotal lookup failed (HTTP ${response.status}).`;
      notes.push(reason);
      return { ok: false, reason };
    }
    const stats = asRecord(asRecord(asRecord(parseJson(response.text))?.data)?.attributes)?.last_analysis_stats;
    const record = asRecord(stats);
    if (!record) {
      const reason = "VirusTotal returned no last_analysis_stats.";
      notes.push(reason);
      return { ok: false, reason };
    }
    const malicious = asNumber(record.malicious) ?? 0;
    const suspicious = asNumber(record?.suspicious) ?? 0;
    const link = `https://www.virustotal.com/gui/url/${id}`;
    if (malicious >= 5) {
      evidence.push(intel("intel.virustotal", 60, "VirusTotal engines flagged this URL", `${malicious} engines called it malicious.`, link));
    } else if (malicious >= 1) {
      evidence.push(intel("intel.virustotal", 35, "VirusTotal has malicious detections", `${malicious} engine(s) called it malicious and ${suspicious} called it suspicious.`, link));
    } else if (suspicious >= 1) {
      evidence.push(intel("intel.virustotal", 15, "VirusTotal has suspicious detections", `${suspicious} engine(s) called it suspicious and none called it malicious.`, link));
    } else {
      evidence.push({
        id: "intel.virustotal",
        level: "info",
        title: "VirusTotal",
        detail: "No malicious or suspicious detections in the last analysis stats.",
        url: link,
        source: "intel",
      });
    }
    return { ok: true };
  } catch (err) {
    const reason = `VirusTotal lookup failed: ${err instanceof Error ? err.message : String(err)}`;
    notes.push(reason);
    return { ok: false, reason };
  }
}

async function webRiskLookup(url: string, key: string, deps: Deps, evidence: EvidenceItem[], notes: string[]): Promise<IntelStep> {
  const endpoint = new URL("https://webrisk.googleapis.com/v1/uris:search");
  endpoint.searchParams.set("uri", url);
  endpoint.searchParams.append("threatTypes", "MALWARE");
  endpoint.searchParams.append("threatTypes", "SOCIAL_ENGINEERING");
  endpoint.searchParams.append("threatTypes", "UNWANTED_SOFTWARE");
  endpoint.searchParams.set("key", key);
  try {
    const response = await fetchLimited(endpoint.toString(), deps, { headers: { accept: "application/json" } });
    if (response.status !== 200) {
      const reason = `Google Web Risk lookup failed (HTTP ${response.status}).`;
      notes.push(reason);
      return { ok: false, reason };
    }
    const threat = asRecord(asRecord(parseJson(response.text))?.threat);
    const types = asArray(threat?.threatTypes).map((item) => asString(item)).filter((item): item is string => Boolean(item));
    if (types.length > 0) {
      evidence.push(intel("intel.webrisk", 70, "Google Web Risk lists this URL", `Threat types: ${types.join(", ")}.`, "https://cloud.google.com/web-risk/docs/lookup-api"));
    } else {
      evidence.push({
        id: "intel.webrisk",
        level: "info",
        title: "Google Web Risk",
        detail: "No malware, social engineering, or unwanted software listing.",
        url: "https://cloud.google.com/web-risk/docs/lookup-api",
        source: "intel",
      });
    }
    return { ok: true };
  } catch (err) {
    const reason = `Google Web Risk lookup failed: ${err instanceof Error ? err.message : String(err)}`;
    notes.push(reason);
    return { ok: false, reason };
  }
}

async function urlscanLookup(url: string, key: string, deps: Deps, evidence: EvidenceItem[], notes: string[]): Promise<IntelStep> {
  const endpoint = `https://urlscan.io/api/v1/search/?q=${encodeURIComponent(`page.url:"${url}"`)}&size=5`;
  try {
    const response = await fetchLimited(endpoint, deps, { headers: { "api-key": key, accept: "application/json" } });
    if (response.status !== 200) {
      const reason = `URLScan lookup failed (HTTP ${response.status}). ${PRODUCT_NAME} does not submit new scans.`;
      notes.push(reason);
      return { ok: false, reason };
    }
    const results = asArray(asRecord(parseJson(response.text))?.results);
    const malicious = results.find((item) => {
      const verdicts = asRecord(asRecord(item)?.verdicts);
      return asBool(asRecord(verdicts?.overall)?.malicious) === true || asBool(asRecord(verdicts?.urlscan)?.malicious) === true;
    });
    if (malicious) {
      const record = asRecord(malicious);
      const uuid = asString(asRecord(record?.task)?.uuid);
      evidence.push(intel("intel.urlscan", 40, "URLScan has a malicious verdict", `A public URLScan result marks this URL malicious. ${PRODUCT_NAME} did not submit a new scan.`, uuid ? `https://urlscan.io/result/${uuid}` : "https://urlscan.io"));
    } else if (results.length === 0) {
      notes.push(`URLScan has no public scans for this URL. ${PRODUCT_NAME} does not submit new scans.`);
    } else {
      evidence.push({
        id: "intel.urlscan",
        level: "info",
        title: "URLScan",
        detail: `Found ${results.length} public scan(s) and none were marked malicious. ${PRODUCT_NAME} does not submit new scans.`,
        url: "https://urlscan.io",
        source: "intel",
      });
    }
    return { ok: true };
  } catch (err) {
    const reason = `URLScan lookup failed: ${err instanceof Error ? err.message : String(err)}`;
    notes.push(reason);
    return { ok: false, reason };
  }
}

function intel(id: string, weight: number, title: string, detail: string, url: string): EvidenceItem {
  return { id, level: "risk", title, detail, url, weight, source: "intel" };
}

import { httpClient } from "./httpClient";
import { API_BASE_URL } from "../config/api";

export const campaignApi = {
  getAll() {
    return httpClient.get("/campaigns");
  },

  remove(id) {
    return httpClient.delete(`/campaigns/${id}`);
  },

  getById(id) {
    return httpClient.get(`/campaigns/${id}`);
  },

  create(formData) {
    return httpClient.post("/campaigns", formData);
  },

  update(id, formData) {
    return httpClient.put(`/campaigns/${id}`, formData);
  },

  setupPipeline(id, payload) {
    const formData = new FormData();
    formData.append("pipeline_name", payload.pipelineName || "");
    formData.append("pipeline_description", payload.pipelineDescription || "");
    formData.append("locations_json", JSON.stringify(payload.locations || []));
    formData.append("job_description", payload.jobDescription || "");
    formData.append("filter_criteria", payload.filterCriteria || "");
    formData.append("platforms_json", JSON.stringify(payload.platforms || []));
    formData.append("activity_days", String(payload.activityDays ?? 180));
    formData.append(
      "require_turkish_eligibility",
      String(payload.requireTurkishEligibility ?? true)
    );

    return httpClient.post(`/campaigns/${id}/pipeline/setup`, formData);
  },

  importRankedResults(id, rankedResultsPath = "") {
    const formData = new FormData();
    formData.append("ranked_results_path", rankedResultsPath);
    return httpClient.post(`/campaigns/${id}/pipeline/import-ranked`, formData);
  },

  getTemplates() {
    return httpClient.get("/campaign-templates");
  },

  saveTemplate(payload) {
    const formData = new FormData();
    formData.append("template_name", payload.templateName || "");
    formData.append("pipeline_description", payload.pipelineDescription || "");
    formData.append("locations_json", JSON.stringify(payload.locations || []));
    formData.append("job_description", payload.jobDescription || "");
    formData.append("filter_criteria", payload.filterCriteria || "");
    formData.append("platforms_json", JSON.stringify(payload.platforms || []));
    formData.append("activity_days", String(payload.activityDays ?? 180));
    formData.append(
      "require_turkish_eligibility",
      String(payload.requireTurkishEligibility ?? true)
    );
    if (payload.sourceCampaignId !== null && payload.sourceCampaignId !== undefined) {
      formData.append("source_campaign_id", String(payload.sourceCampaignId));
    }
    return httpClient.post("/campaign-templates", formData);
  },

  getPipelineRuns(id) {
    return httpClient.get(`/campaigns/${id}/pipeline/runs`);
  },

  getPipelineRunDiagnostics(id, runId) {
    return httpClient.get(`/campaigns/${id}/pipeline/runs/${runId}/diagnostics`);
  },

  getSearchResultsStatus(id) {
    return httpClient.get(`/campaigns/${id}/pipeline/search-results-status`);
  },

  getRankedResultsStatus(id) {
    return httpClient.get(`/campaigns/${id}/pipeline/ranked-results-status`);
  },

  getRankings(id) {
    return httpClient.get(`/campaigns/${id}/rankings`);
  },

  getConfigVersions(id) {
    return httpClient.get(`/campaigns/${id}/pipeline/config-versions`);
  },

  updateConfig(id, payload) {
    const formData = new FormData();
    formData.append("pipeline_name", payload.pipelineName || "");
    formData.append("pipeline_description", payload.pipelineDescription || "");
    formData.append("locations_json", JSON.stringify(payload.locations || []));
    formData.append("job_description", payload.jobDescription || "");
    formData.append("filter_criteria", payload.filterCriteria || "");
    formData.append("platforms_json", JSON.stringify(payload.platforms || []));
    formData.append("activity_days", String(payload.activityDays ?? 180));
    formData.append(
      "require_turkish_eligibility",
      String(payload.requireTurkishEligibility ?? true)
    );
    return httpClient.put(`/campaigns/${id}/pipeline/config`, formData);
  },

  getIntegrationSettings() {
    return httpClient.get("/settings/integrations");
  },

  updateIntegrationSettings(payload) {
    return httpClient.put("/settings/integrations", payload);
  },

  getContactedCandidatesStatus() {
    return httpClient.get("/settings/contacted-candidates");
  },

  getContactedCandidatesLogs() {
    return httpClient.get("/settings/contacted-candidates/logs");
  },

  uploadContactedCandidates(file) {
    const formData = new FormData();
    formData.append("file", file);
    return httpClient.post("/settings/contacted-candidates", formData);
  },

  deleteContactedCandidates() {
    return httpClient.delete("/settings/contacted-candidates");
  },

  async downloadContactedCandidates() {
    const token = localStorage.getItem("hr_auth_token");
    const response = await fetch(`${API_BASE_URL}/settings/contacted-candidates/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) throw new Error("Could not download contacted candidates file.");
    const blob = await response.blob();
    const disposition = response.headers.get("Content-Disposition");
    let filename = "contacted_candidates.xlsx";
    if (disposition && disposition.includes("filename=")) {
      filename = disposition.split("filename=")[1].replace(/["']/g, "").trim();
    }
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(url);
  },

  async downloadComparisonReport() {
    const token = localStorage.getItem("hr_auth_token");
    const response = await fetch(`${API_BASE_URL}/settings/contacted-candidates/comparison-report`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) throw new Error("Could not download comparison report.");
    const blob = await response.blob();
    const disposition = response.headers.get("Content-Disposition");
    let filename = "contacted_hr_vs_ai_comparison.xlsx";
    if (disposition && disposition.includes("filename=")) {
      filename = disposition.split("filename=")[1].replace(/["']/g, "").trim();
    }
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(url);
  },

  getScoringExplainer(id) {
    return httpClient.get(`/campaigns/${id}/pipeline/scoring-explainer`);
  },

  getUsageSummary(id) {
    return httpClient.get(`/campaigns/${id}/pipeline/usage-summary`);
  },

  runPipeline(id, runType = "full", maxCandidates = null) {
    const formData = new FormData();
    formData.append("run_type", runType);
    if (maxCandidates !== null && maxCandidates !== undefined) {
      formData.append("max_candidates", String(maxCandidates));
    }
    return httpClient.post(`/campaigns/${id}/pipeline/run`, formData);
  },

  getCandidatesByCampaign(id, page = 1, pageSize = 10, versionNumber = null) {
    let url = `/campaigns/${id}/candidates?page=${page}&page_size=${pageSize}`;
    if (versionNumber !== null && versionNumber !== undefined && versionNumber !== "") {
      url += `&version_number=${encodeURIComponent(versionNumber)}`;
    }
    return httpClient.get(url);
  },

  async exportRankedCsv(id) {
    const token = localStorage.getItem("hr_auth_token") || "";

    const response = await fetch(
      `${API_BASE_URL}/campaigns/${id}/pipeline/export-ranked-csv`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );

    if (!response.ok) {
      let message = "CSV export failed";
      try {
        const errorBody = await response.json();
        message = errorBody.detail || errorBody.message || message;
      } catch {
        message = response.statusText || message;
      }
      throw new Error(message);
    }

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = `campaign_${id}_ranked_results.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
  },

  async exportSearchCsv(id) {
    const token = localStorage.getItem("hr_auth_token") || "";

    const response = await fetch(
      `${API_BASE_URL}/campaigns/${id}/pipeline/export-search-csv`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );

    if (!response.ok) {
      let message = "CSV export failed";
      try {
        const errorBody = await response.json();
        message = errorBody.detail || errorBody.message || message;
      } catch {
        message = response.statusText || message;
      }
      throw new Error(message);
    }

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = `campaign_${id}_search_results.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
  },
};
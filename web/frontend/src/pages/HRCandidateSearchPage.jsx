import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { campaignApi } from "../api/campaignApi";
import { candidateApi } from "../api/candidateApi";
import { AppHeader } from "../components/layout/AppHeader";
import { Sidebar } from "../components/layout/Sidebar";
import { Card } from "../components/ui/Card";
import { Button } from "../components/ui/Button";
import { ErrorBoundary } from "../components/ui/ErrorBoundary";
import { Icons } from "../components/ui/Icon";
import { KPI } from "../components/ui/KPI";
import { API_BASE_URL } from "../config/api";
import { EMPTY_CAMPAIGN_FORM } from "../constants/defaults";
import { CampaignDetailModal } from "../features/campaigns/CampaignDetailModal";
import { CampaignDeleteModal } from "../features/campaigns/CampaignDeleteModal";
import { CampaignEditModal } from "../features/campaigns/CampaignEditModal";
import { CampaignPanel } from "../features/campaigns/CampaignPanel";
import { PipelineCampaignCreateForm } from "../features/campaigns/PipelineCampaignCreateForm";
import { PipelineConfigEditModal } from "../features/campaigns/PipelineConfigEditModal";
import { PipelineConfigVersionList } from "../features/campaigns/PipelineConfigVersionList";
import { PipelineErrorModal } from "../features/campaigns/PipelineErrorModal";
import { PipelineRunStatus } from "../features/campaigns/PipelineRunStatus";
import { CandidateDetailModal } from "../features/candidates/CandidateDetailModal";
import { CandidateEditModal } from "../features/candidates/CandidateEditModal";
import { CandidatePanel } from "../features/candidates/CandidatePanel";
import { PlatformSettingsPanel } from "../features/settings/PlatformSettingsPanel";
import { useCampaignForm } from "../hooks/useCampaignForm";
import { useHrData } from "../hooks/useHrData";
import {
  campaignToEditForm,
  campaignToFormData,
  mapCampaignFromApi,
  mapCampaignTemplateFromApi,
  mapConfigVersionFromApi,
} from "../mappers/campaignMapper";
import { candidateToFormData, mapCandidateFromApi } from "../mappers/candidateMapper";

const DEFAULT_JOB_DESCRIPTION = `# Senior ML Engineer - NLP / Large Language Models

## About the Role

We are looking for a Senior Machine Learning Engineer with deep expertise in
Natural Language Processing (NLP) and Large Language Models (LLMs). You will
design and deploy production-grade NLP systems and help shape our AI strategy.
`;

const DEFAULT_FILTER_CRITERIA = `# Candidate Filtering Criteria

## Accept (ALL must be met)

1. Seniority: 7+ years of experience, OR Senior / Staff / Principal / Lead title
2. NLP Depth: Must have meaningful NLP experience
3. ML Foundation: Strong background in ML
4. Turkey Connection: Currently based in Turkey, OR has a Turkish background
`;

function buildInitialLocations(locationText = "") {
  const parsed = locationText
    .split(/[\/,]/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
    .map((name) => ({ name, hint: `Focus on ${name}-based professionals` }));

  if (parsed.length > 0) {
    return parsed;
  }

  return [
    {
      name: "turkey",
      hint: "Focus on Turkey-based professionals (Istanbul, Ankara, Izmir)",
    },
    {
      name: "us",
      hint: "Focus on Turkish diaspora professionals",
    },
  ];
}

function mapCampaignCandidate(item) {
  const base = mapCandidateFromApi(item);
  return {
    ...base,
    ranking: item.ranking || null,
  };
}

export default function HRCandidateSearchPage({ currentUser, onSignOut }) {
  const {
    campaigns,
    candidates,
    skillSuggestions,
    loading,
    apiError,
    setApiError,
    loadCampaigns,
    loadCandidates,
    loadSkills,
  } = useHrData();

  const editFormHook = useCampaignForm(EMPTY_CAMPAIGN_FORM);

  const [view, setView] = useState("dashboard");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [refreshing, setRefreshing] = useState(false);

  const [showCreate, setShowCreate] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState("");
  const [createForm, setCreateForm] = useState({
    name: "",
    description: "",
    locations: buildInitialLocations(""),
    platforms: ["github", "huggingface", "kaggle"],
    activityDays: 180,
    requireTurkishEligibility: true,
    jobDescription: DEFAULT_JOB_DESCRIPTION,
    filterCriteria: DEFAULT_FILTER_CRITERIA,
  });
  const [campaignTemplates, setCampaignTemplates] = useState([]);

  const [selectedCampaign, setSelectedCampaign] = useState(null);
  const [editingCampaign, setEditingCampaign] = useState(null);
  const [editingPipelineConfig, setEditingPipelineConfig] = useState(null);
  const [editingPipelineConfigLoading, setEditingPipelineConfigLoading] = useState(false);
  const [editingHasExistingPipeline, setEditingHasExistingPipeline] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [campaignToDelete, setCampaignToDelete] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [selectedCandidate, setSelectedCandidate] = useState(null);
  const [editingCandidate, setEditingCandidate] = useState(null);
  const [scoringExplainer, setScoringExplainer] = useState(null);
  const [usageSummary, setUsageSummary] = useState(null);

  const [dashboardCampaignId, setDashboardCampaignId] = useState("");
  const [dashboardSelectedVersion, setDashboardSelectedVersion] = useState("");
  const [dashboardConfigVersions, setDashboardConfigVersions] = useState([]);
  const [dashboardConfigVersionsLoading, setDashboardConfigVersionsLoading] = useState(false);
  const [dashboardCandidates, setDashboardCandidates] = useState([]);
  const [dashboardPage, setDashboardPage] = useState(1);
  const [dashboardTotalPages, setDashboardTotalPages] = useState(0);
  const [dashboardLoadingCandidates, setDashboardLoadingCandidates] = useState(false);

  const [pipelineCampaignId, setPipelineCampaignId] = useState("");
  const [pipelineRuns, setPipelineRuns] = useState([]);
  const [rankings, setRankings] = useState([]);
  const [pipelineBusy, setPipelineBusy] = useState(false);
  const [pipelineError, setPipelineError] = useState("");
  const [pipelineMessage, setPipelineMessage] = useState("");
  const [pipelineMaxCandidates, setPipelineMaxCandidates] = useState("100");
  const [campaignArtifactStatus, setCampaignArtifactStatus] = useState({});
  const [campaignExportBusy, setCampaignExportBusy] = useState({});
  const [configVersions, setConfigVersions] = useState([]);
  const [configVersionsLoading, setConfigVersionsLoading] = useState(false);
  const [configEditOpen, setConfigEditOpen] = useState(false);
  const [configEditBusy, setConfigEditBusy] = useState(false);
  const [configEditError, setConfigEditError] = useState("");
  const [diagnosticsModalOpen, setDiagnosticsModalOpen] = useState(false);
  const [diagnosticsTarget, setDiagnosticsTarget] = useState(null);
  const [diagnosticsData, setDiagnosticsData] = useState(null);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
  const [diagnosticsError, setDiagnosticsError] = useState("");
  const autoImportedRunIdsRef = useRef(new Set());

  const activeCampaigns = useMemo(
    () => campaigns.filter((campaign) => campaign.status === "Active"),
    [campaigns]
  );

  const pastCampaigns = useMemo(
    () => campaigns.filter((campaign) => campaign.status === "Past"),
    [campaigns]
  );

  const selectedDashboardCampaign = useMemo(
    () =>
      campaigns.find((campaign) => String(campaign.id) === String(dashboardCampaignId)) ||
      null,
    [campaigns, dashboardCampaignId]
  );

  const selectedPipelineCampaign = useMemo(
    () =>
      campaigns.find((campaign) => String(campaign.id) === String(pipelineCampaignId)) ||
      null,
    [campaigns, pipelineCampaignId]
  );

  const rankingsByCandidateId = useMemo(() => {
    const lookup = new Map();
    rankings.forEach((ranking) => {
      lookup.set(Number(ranking.candidate_id), ranking);
    });
    return lookup;
  }, [rankings]);

  const candidatesWithRanking = useMemo(
    () =>
      candidates.map((candidate) => ({
        ...candidate,
        ranking: rankingsByCandidateId.get(Number(candidate.id)) || null,
      })),
    [candidates, rankingsByCandidateId]
  );

  const filteredCandidates = useMemo(() => {
    return candidatesWithRanking.filter((candidate) => {
      const searchText = `
        ${candidate.name || ""}
        ${candidate.role || ""}
        ${candidate.location || ""}
        ${candidate.email || ""}
        ${(candidate.skills || []).join(" ")}
      `.toLowerCase();

      const matchesQuery = searchText.includes(query.toLowerCase());
      const matchesStatus =
        statusFilter === "All" || candidate.status === statusFilter;

      return matchesQuery && matchesStatus;
    });
  }, [candidatesWithRanking, query, statusFilter]);

  const pipelineRunning = useMemo(
    () => pipelineRuns.some((run) => run.status === "Running"),
    [pipelineRuns]
  );

  const activePipelineRun = useMemo(
    () => pipelineRuns.find((run) => run.status === "Running") || null,
    [pipelineRuns]
  );

  const bannerPipelineRun = useMemo(() => {
    if (activePipelineRun) {
      return activePipelineRun;
    }
    const latestRun = pipelineRuns[0];
    if (latestRun && (latestRun.status === "Failed" || latestRun.error_summary)) {
      return latestRun;
    }
    return null;
  }, [activePipelineRun, pipelineRuns]);

  const currentConfigVersion = useMemo(
    () => configVersions.find((version) => version.isCurrent) || null,
    [configVersions]
  );

  const getArtifactStatus = (campaignId) => {
    const key = String(campaignId || "");
    return (
      campaignArtifactStatus[key] || {
        checking: false,
        searchResultsExists: false,
        searchResultsFileCount: 0,
        searchResultsTotalCandidates: 0,
        rankedResultsExists: false,
      }
    );
  };

  const refreshArtifactStatuses = async (campaignIds) => {
    const normalizedIds = [...new Set((campaignIds || []).map((id) => String(id)).filter(Boolean))];
    if (normalizedIds.length === 0) {
      return;
    }

    setCampaignArtifactStatus((prev) => {
      const next = { ...prev };
      normalizedIds.forEach((id) => {
        next[id] = {
          ...(next[id] || {}),
          checking: true,
        };
      });
      return next;
    });

    const updates = await Promise.all(
      normalizedIds.map(async (id) => {
        try {
          const [rankedStatus, searchStatus] = await Promise.all([
            campaignApi.getRankedResultsStatus(id),
            campaignApi.getSearchResultsStatus(id),
          ]);

          return [
            id,
            {
              checking: false,
              rankedResultsExists: Boolean(rankedStatus?.exists),
              searchResultsExists: Boolean(searchStatus?.exists),
              searchResultsFileCount: Number(searchStatus?.file_count || 0),
              searchResultsTotalCandidates: Number(searchStatus?.total_candidates || 0),
            },
          ];
        } catch {
          return [
            id,
            {
              checking: false,
              rankedResultsExists: false,
              searchResultsExists: false,
              searchResultsFileCount: 0,
              searchResultsTotalCandidates: 0,
            },
          ];
        }
      })
    );

    setCampaignArtifactStatus((prev) => {
      const next = { ...prev };
      updates.forEach(([id, status]) => {
        next[id] = {
          ...(next[id] || {}),
          ...status,
        };
      });
      return next;
    });
  };

  useEffect(() => {
    if (!dashboardCampaignId && activeCampaigns.length > 0) {
      setDashboardCampaignId(String(activeCampaigns[0].id));
    }
  }, [dashboardCampaignId, activeCampaigns]);

  useEffect(() => {
    if (!pipelineCampaignId && activeCampaigns.length > 0) {
      setPipelineCampaignId(String(activeCampaigns[0].id));
    }
  }, [pipelineCampaignId, activeCampaigns]);

  const loadDashboardCandidates = useCallback(async () => {
    if (!dashboardCampaignId) {
      setDashboardCandidates([]);
      setDashboardPage(1);
      setDashboardTotalPages(0);
      return;
    }

    setDashboardLoadingCandidates(true);
    try {
      const data = await campaignApi.getCandidatesByCampaign(
        dashboardCampaignId,
        1,
        300,
        dashboardSelectedVersion || null
      );

      const mapped = (data.items || []).map(mapCampaignCandidate);
      setDashboardCandidates(mapped);
      setDashboardTotalPages(Math.max(1, Math.ceil(mapped.length / 10)));
    } catch (error) {
      setApiError(error.message || "Could not load campaign candidates.");
    } finally {
      setDashboardLoadingCandidates(false);
    }
  }, [dashboardCampaignId, dashboardSelectedVersion, setApiError]);

  useEffect(() => {
    loadDashboardCandidates();
  }, [loadDashboardCandidates]);

  useEffect(() => {
    if (view === "dashboard" && dashboardCampaignId) {
      loadDashboardCandidates();
    }
  }, [view, dashboardCampaignId, loadDashboardCandidates]);

  useEffect(() => {
    if (!dashboardCampaignId) {
      setDashboardConfigVersions([]);
      setDashboardSelectedVersion("");
      return;
    }

    let cancelled = false;
    setDashboardConfigVersionsLoading(true);
    campaignApi
      .getConfigVersions(dashboardCampaignId)
      .then((rows) => {
        if (!cancelled) {
          const mapped = Array.isArray(rows) ? rows.map(mapConfigVersionFromApi) : [];
          setDashboardConfigVersions(mapped);
        }
      })
      .catch(() => {
        if (!cancelled) setDashboardConfigVersions([]);
      })
      .finally(() => {
        if (!cancelled) setDashboardConfigVersionsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [dashboardCampaignId]);

  useEffect(() => {
    if (!dashboardCampaignId) {
      setScoringExplainer(null);
      return;
    }

    let cancelled = false;
    campaignApi
      .getScoringExplainer(dashboardCampaignId)
      .then((data) => {
        if (!cancelled) setScoringExplainer(data);
      })
      .catch(() => {
        if (!cancelled) setScoringExplainer(null);
      });

    return () => {
      cancelled = true;
    };
  }, [dashboardCampaignId]);

  const loadConfigVersions = async (campaignId) => {
    if (!campaignId) {
      setConfigVersions([]);
      return;
    }

    setConfigVersionsLoading(true);
    try {
      const rows = await campaignApi.getConfigVersions(campaignId);
      setConfigVersions(Array.isArray(rows) ? rows.map(mapConfigVersionFromApi) : []);
    } catch (error) {
      setPipelineError(error.message || "Could not load config version history.");
    } finally {
      setConfigVersionsLoading(false);
    }
  };

  const openConfigEdit = () => {
    setConfigEditError("");
    setConfigEditOpen(true);
  };

  const closeConfigEdit = () => {
    setConfigEditOpen(false);
    setConfigEditError("");
  };

  const saveConfigEdit = async (payload) => {
    if (!pipelineCampaignId) {
      return;
    }

    if (!payload.pipelineName) {
      setConfigEditError("Campaign name is required.");
      return;
    }
    if (payload.locations.length === 0) {
      setConfigEditError("At least one location is required.");
      return;
    }
    if (!payload.jobDescription.trim() || !payload.filterCriteria.trim()) {
      setConfigEditError("Job description and filter criteria are required.");
      return;
    }

    setConfigEditBusy(true);
    setConfigEditError("");
    try {
      const result = await campaignApi.updateConfig(pipelineCampaignId, payload);
      setConfigEditOpen(false);
      setPipelineMessage(
        result?.new_version_created
          ? `Saved as config version ${result.version_number}. Run the pipeline to see new results.`
          : "Config updated."
      );
      await loadConfigVersions(pipelineCampaignId);
      refreshArtifactStatuses([pipelineCampaignId]).catch(() => {});
    } catch (error) {
      setConfigEditError(error.message || "Could not save config changes.");
    } finally {
      setConfigEditBusy(false);
    }
  };

  useEffect(() => {
    if (!pipelineCampaignId) {
      return;
    }

    const load = async () => {
      try {
        const [runs, rankingItems] = await Promise.all([
          campaignApi.getPipelineRuns(pipelineCampaignId),
          campaignApi.getRankings(pipelineCampaignId),
        ]);
        setPipelineRuns(Array.isArray(runs) ? runs : []);
        setRankings(Array.isArray(rankingItems) ? rankingItems : []);
        await loadConfigVersions(pipelineCampaignId);
      } catch (error) {
        setPipelineError(error.message || "Could not load pipeline state.");
      }
    };

    load();
  }, [pipelineCampaignId]);

  useEffect(() => {
    if (!pipelineCampaignId) {
      setUsageSummary(null);
      return;
    }

    campaignApi
      .getUsageSummary(pipelineCampaignId)
      .then((data) => setUsageSummary(data))
      .catch(() => setUsageSummary(null));
  }, [pipelineCampaignId, pipelineRuns.length]);

  useEffect(() => {
    if (!pipelineCampaignId) {
      return;
    }

    const token = localStorage.getItem("hr_auth_token");
    if (!token) {
      return;
    }

    const url = `${API_BASE_URL}/campaigns/${pipelineCampaignId}/pipeline/events?token=${encodeURIComponent(token)}`;
    const eventSource = new EventSource(url);

    const upsertRun = async (run) => {
      if (!run || !run.id) {
        return;
      }

      setPipelineRuns((previousRuns) => {
        const existingIndex = previousRuns.findIndex((item) => item.id === run.id);

        if (existingIndex === -1) {
          return [run, ...previousRuns];
        }

        const nextRuns = [...previousRuns];
        nextRuns[existingIndex] = {
          ...nextRuns[existingIndex],
          ...run,
        };
        return nextRuns;
      });

      if (
        run.status === "Completed" &&
        (run.run_type === "full" || run.run_type === "rank" || run.run_type === "search") &&
        !autoImportedRunIdsRef.current.has(run.id)
      ) {
        autoImportedRunIdsRef.current.add(run.id);

        try {
          setPipelineMessage("Pipeline completed. Importing ranked results...");
          await campaignApi.importRankedResults(pipelineCampaignId, "");
          loadDashboardCandidates().catch(() => {});
        } catch (error) {
          setPipelineError(
            error?.message ||
              "Pipeline finished but ranked results import failed. You can import manually."
          );
        }
      }

      if (run.status === "Completed") {
        campaignApi
          .getRankings(pipelineCampaignId)
          .then((items) => setRankings(Array.isArray(items) ? items : []))
          .catch(() => {});

        loadCandidates().catch(() => {});
        loadCampaigns().catch(() => {});
        loadDashboardCandidates().catch(() => {});
        refreshArtifactStatuses([pipelineCampaignId]).catch(() => {});
        loadConfigVersions(pipelineCampaignId).catch(() => {});
      } else if (run.status === "Failed") {
        loadCampaigns().catch(() => {});
      }
    };

    eventSource.addEventListener("pipeline_run_update", async (event) => {
      try {
        const payload = JSON.parse(event.data || "{}");
        await upsertRun(payload.run);
      } catch {
        // Ignore malformed SSE payloads.
      }
    });

    eventSource.onerror = () => {
      eventSource.close();
    };

    return () => {
      eventSource.close();
    };
  }, [pipelineCampaignId, loadCampaigns, loadCandidates, loadDashboardCandidates]);

  useEffect(() => {
    if (campaigns.length === 0) {
      setCampaignArtifactStatus({});
      return;
    }

    refreshArtifactStatuses(campaigns.map((campaign) => campaign.id)).catch(() => {});
  }, [campaigns]);

  const loadCampaignTemplates = async () => {
    try {
      const rows = await campaignApi.getTemplates();
      setCampaignTemplates(rows.map(mapCampaignTemplateFromApi));
    } catch (error) {
      // Non-fatal — saved configs are a convenience, not required to create a campaign.
      console.error("Failed to load saved campaign configs:", error);
    }
  };

  const openCreateCampaign = () => {
    setCreateError("");
    setCreateForm({
      name: "",
      description: "",
      locations: buildInitialLocations(""),
      platforms: ["github", "huggingface", "kaggle"],
      activityDays: 180,
      requireTurkishEligibility: true,
      jobDescription: DEFAULT_JOB_DESCRIPTION,
      filterCriteria: DEFAULT_FILTER_CRITERIA,
    });
    setShowCreate(true);
    loadCampaignTemplates();
  };

  const applyCampaignTemplate = (templateId) => {
    const template = campaignTemplates.find((item) => item.id === templateId);
    if (!template) {
      return;
    }
    setCreateError("");
    setCreateForm({
      name: template.templateName || "",
      description: template.pipelineDescription || "",
      locations:
        template.locations.length > 0 ? template.locations : buildInitialLocations(""),
      platforms:
        Array.isArray(template.platforms) && template.platforms.length > 0
          ? template.platforms
          : ["github", "huggingface", "kaggle"],
      activityDays: Number(template.activityDays || 180),
      requireTurkishEligibility:
        template.requireTurkishEligibility === undefined ||
        template.requireTurkishEligibility === null
          ? true
          : Boolean(template.requireTurkishEligibility),
      jobDescription: template.jobDescription || DEFAULT_JOB_DESCRIPTION,
      filterCriteria: template.filterCriteria || DEFAULT_FILTER_CRITERIA,
    });
  };

  const updateCreateForm = (field, value) => {
    setCreateForm((prev) => ({
      ...prev,
      [field]: value,
    }));
    setCreateError("");
  };

  const updateCreateLocation = (index, key, value) => {
    setCreateForm((prev) => ({
      ...prev,
      locations: prev.locations.map((item, idx) =>
        idx === index ? { ...item, [key]: value } : item
      ),
    }));
  };

  const addCreateLocation = () => {
    setCreateForm((prev) => ({
      ...prev,
      locations: [...prev.locations, { name: "", hint: "" }],
    }));
  };

  const removeCreateLocation = (index) => {
    setCreateForm((prev) => ({
      ...prev,
      locations: prev.locations.filter((_, idx) => idx !== index),
    }));
  };

  const createCampaign = async () => {
    setCreateError("");

    const cleanedLocations = (createForm.locations || [])
      .map((item) => ({
        name: (item.name || "").trim(),
        hint: (item.hint || "").trim(),
      }))
      .filter((item) => item.name);

    if (!createForm.name.trim()) {
      setCreateError("Campaign name is required.");
      return;
    }

    if (!createForm.description.trim()) {
      setCreateError("Campaign description is required.");
      return;
    }

    if (cleanedLocations.length === 0) {
      setCreateError("At least one location is required.");
      return;
    }

    if (!createForm.jobDescription.trim() || !createForm.filterCriteria.trim()) {
      setCreateError("Job description and filter criteria are required.");
      return;
    }

    setCreateBusy(true);
    try {
      const baseFormData = new FormData();
      baseFormData.append("campaign_name", createForm.name.trim());
      baseFormData.append("location", cleanedLocations.map((item) => item.name).join(", "));
      baseFormData.append("position_name", createForm.name.trim());
      baseFormData.append("experience", "3-5");
      // No default tags here on purpose -- a hardcoded "NLP, LLM, Python" used to apply to every
      // new campaign regardless of role. Real tags come from a completed pipeline run's
      // AI-designed capabilities, or a recruiter can add their own via Edit Manually.
      baseFormData.append("desired_skills", "");
      baseFormData.append("target_profiles", "25");

      const created = await campaignApi.create(baseFormData);
      const campaignId = created.campaign_id;

      await campaignApi.setupPipeline(campaignId, {
        pipelineName: createForm.name.trim(),
        pipelineDescription: createForm.description.trim(),
        locations: cleanedLocations,
        platforms: Array.isArray(createForm.platforms) ? createForm.platforms : [],
        activityDays: Number(createForm.activityDays || 180),
        requireTurkishEligibility: createForm.requireTurkishEligibility ?? true,
        jobDescription: createForm.jobDescription,
        filterCriteria: createForm.filterCriteria,
      });

      try {
        await campaignApi.saveTemplate({
          templateName: createForm.name.trim(),
          pipelineDescription: createForm.description.trim(),
          locations: cleanedLocations,
          platforms: Array.isArray(createForm.platforms) ? createForm.platforms : [],
          activityDays: Number(createForm.activityDays || 180),
          requireTurkishEligibility: createForm.requireTurkishEligibility ?? true,
          jobDescription: createForm.jobDescription,
          filterCriteria: createForm.filterCriteria,
          sourceCampaignId: campaignId,
        });
        loadCampaignTemplates();
      } catch (templateError) {
        // Non-fatal — the campaign itself was created successfully either way.
        console.error("Failed to save campaign config for reuse:", templateError);
      }

      await Promise.all([loadCampaigns(), loadSkills()]);

      setDashboardCampaignId(String(campaignId));
      setPipelineCampaignId(String(campaignId));
      setPipelineMessage(
        'Campaign config saved. Nothing is searched yet — click "Run Pipeline" below to find candidates.'
      );
      setShowCreate(false);
      setView("pipeline");
    } catch (error) {
      setCreateError(error.message);
    } finally {
      setCreateBusy(false);
    }
  };

  const openEditCampaign = async (campaign) => {
    setSelectedCampaign(null);
    setEditingCampaign(campaign);
    editFormHook.resetForm(campaignToEditForm(campaign));
    setEditingPipelineConfigLoading(true);
    setEditingHasExistingPipeline(false);

    const fallbackConfig = {
      pipelineDescription: campaign.campaignName || "",
      locations: buildInitialLocations(campaign.location || ""),
      platforms: ["github", "huggingface", "kaggle"],
      activityDays: 180,
      requireTurkishEligibility: true,
      jobDescription: DEFAULT_JOB_DESCRIPTION,
      filterCriteria: DEFAULT_FILTER_CRITERIA,
    };

    try {
      const rows = await campaignApi.getConfigVersions(campaign.id);
      const versions = Array.isArray(rows) ? rows.map(mapConfigVersionFromApi) : [];
      const current = versions.find((v) => v.isCurrent) || versions[0] || null;
      if (current) {
        setEditingHasExistingPipeline(true);
        setEditingPipelineConfig({
          pipelineDescription: current.pipelineDescription || campaign.campaignName || "",
          locations:
            Array.isArray(current.locations) && current.locations.length > 0
              ? current.locations
              : buildInitialLocations(campaign.location || ""),
          platforms: Array.isArray(current.platforms)
            ? current.platforms
            : ["github", "huggingface", "kaggle"],
          activityDays: Number(current.activityDays || 180),
          requireTurkishEligibility: Boolean(current.requireTurkishEligibility),
          jobDescription: current.jobDescription || DEFAULT_JOB_DESCRIPTION,
          filterCriteria: current.filterCriteria || DEFAULT_FILTER_CRITERIA,
        });
      } else {
        setEditingPipelineConfig(fallbackConfig);
      }
    } catch {
      setEditingPipelineConfig(fallbackConfig);
    } finally {
      setEditingPipelineConfigLoading(false);
    }
  };

  const updateEditingPipelineConfig = (field, value) => {
    setEditingPipelineConfig((prev) => (prev ? { ...prev, [field]: value } : prev));
    editFormHook.setFormError("");
  };

  const updateEditingLocation = (index, key, value) => {
    setEditingPipelineConfig((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        locations: (prev.locations || []).map((item, idx) =>
          idx === index ? { ...item, [key]: value } : item
        ),
      };
    });
  };

  const addEditingLocation = () => {
    setEditingPipelineConfig((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        locations: [...(prev.locations || []), { name: "", hint: "" }],
      };
    });
  };

  const removeEditingLocation = (index) => {
    setEditingPipelineConfig((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        locations: (prev.locations || []).filter((_, idx) => idx !== index),
      };
    });
  };

  const updateCampaign = async () => {
    if (!editingCampaign) return;
    editFormHook.setFormError("");

    const trimmedName = (editFormHook.campaignForm.campaignName || "").trim();
    if (!trimmedName) {
      editFormHook.setFormError("Campaign name is required.");
      return;
    }

    let cleanedLocations = [];
    if (editingPipelineConfig) {
      cleanedLocations = (editingPipelineConfig.locations || [])
        .map((item) => ({
          name: (item.name || "").trim(),
          hint: (item.hint || "").trim(),
        }))
        .filter((item) => item.name);

      if (cleanedLocations.length === 0) {
        editFormHook.setFormError("At least one location is required.");
        return;
      }

      if (
        !(editingPipelineConfig.jobDescription || "").trim() ||
        !(editingPipelineConfig.filterCriteria || "").trim()
      ) {
        editFormHook.setFormError("Job description and filter criteria are required.");
        return;
      }
    }

    setEditSaving(true);
    try {
      const syncedForm = {
        ...editFormHook.campaignForm,
        campaignName: trimmedName,
        positionName: (editFormHook.campaignForm.positionName || trimmedName).trim(),
        location:
          cleanedLocations.length > 0
            ? cleanedLocations.map((l) => l.name).join(", ")
            : editFormHook.campaignForm.location,
      };

      await campaignApi.update(
        editingCampaign.id,
        campaignToFormData(syncedForm, editFormHook.selectedSkills)
      );

      if (editingPipelineConfig) {
        const configPayload = {
          pipelineName: trimmedName,
          pipelineDescription:
            (editingPipelineConfig.pipelineDescription || trimmedName).trim(),
          locations: cleanedLocations,
          platforms: Array.isArray(editingPipelineConfig.platforms)
            ? editingPipelineConfig.platforms
            : [],
          activityDays: Number(editingPipelineConfig.activityDays || 180),
          requireTurkishEligibility: Boolean(
            editingPipelineConfig.requireTurkishEligibility
          ),
          jobDescription: editingPipelineConfig.jobDescription,
          filterCriteria: editingPipelineConfig.filterCriteria,
        };

        if (editingHasExistingPipeline) {
          await campaignApi.updateConfig(editingCampaign.id, configPayload);
        } else {
          await campaignApi.setupPipeline(editingCampaign.id, configPayload);
        }
      }

      const editedId = editingCampaign.id;
      setEditingCampaign(null);
      setEditingPipelineConfig(null);
      await Promise.all([loadCampaigns(), loadSkills()]);
      if (String(pipelineCampaignId) === String(editedId)) {
        loadConfigVersions(editedId).catch(() => {});
      }
    } catch (error) {
      editFormHook.setFormError(error.message || "Could not update campaign.");
    } finally {
      setEditSaving(false);
    }
  };

  const updateCandidate = async (candidate) => {
    try {
      await candidateApi.update(candidate.id, candidateToFormData(candidate));
      setEditingCandidate(null);
      await loadCandidates();
    } catch (error) {
      setApiError(error.message);
    }
  };

  const refreshCandidates = async () => {
    setRefreshing(true);
    setApiError("");

    try {
      await candidateApi.refresh();
      await loadCandidates();
    } catch {
      setApiError("Could not refresh candidates.");
    } finally {
      setRefreshing(false);
    }
  };

  const runPipeline = async (runType = "full") => {
    if (!pipelineCampaignId) {
      setPipelineError("Select a campaign first.");
      return;
    }

    let parsedMax = null;
    const trimmed = (pipelineMaxCandidates || "").trim();
    if (trimmed !== "") {
      const num = Number.parseInt(trimmed, 10);
      if (!Number.isFinite(num) || num < 1) {
        setPipelineError("Max candidates must be at least 1.");
        return;
      }
      parsedMax = num;
    }

    setPipelineError("");
    setPipelineMessage("");
    setPipelineBusy(true);
    try {
      const response = await campaignApi.runPipeline(
        pipelineCampaignId,
        runType,
        parsedMax
      );
      setPipelineMessage(
        parsedMax
          ? `Pipeline started (run #${response.run_id}) with max_candidates=${parsedMax}. Please wait while it is running.`
          : `Pipeline started (run #${response.run_id}) with the default cap (100 candidates). Please wait while it is running.`
      );
      const runs = await campaignApi.getPipelineRuns(pipelineCampaignId);
      setPipelineRuns(Array.isArray(runs) ? runs : []);
    } catch (error) {
      setPipelineError(error.message);
    } finally {
      setPipelineBusy(false);
    }
  };

  const exportSearchCsv = async (campaignId) => {
    if (!campaignId) {
      setApiError("Select a campaign first.");
      return;
    }

    const artifactStatus = getArtifactStatus(campaignId);
    if (!artifactStatus.searchResultsExists) {
      setApiError("No search results found for export yet.");
      return;
    }

    const exportKey = `${campaignId}:search`;

    setApiError("");
    setCampaignExportBusy((prev) => ({
      ...prev,
      [exportKey]: true,
    }));
    try {
      await campaignApi.exportSearchCsv(campaignId);
    } catch (error) {
      setApiError(error.message || "Search CSV export failed.");
    } finally {
      setCampaignExportBusy((prev) => ({
        ...prev,
        [exportKey]: false,
      }));
    }
  };

  const exportRankedCsv = async (campaignId) => {
    if (!campaignId) {
      setApiError("Select a campaign first.");
      return;
    }

    const artifactStatus = getArtifactStatus(campaignId);
    if (!artifactStatus.rankedResultsExists) {
      setApiError("No ranked results file found for export yet.");
      return;
    }

    const exportKey = `${campaignId}:ranked`;

    setApiError("");
    setCampaignExportBusy((prev) => ({
      ...prev,
      [exportKey]: true,
    }));
    try {
      await campaignApi.exportRankedCsv(campaignId);
    } catch (error) {
      setApiError(error.message || "Ranked CSV export failed.");
    } finally {
      setCampaignExportBusy((prev) => ({
        ...prev,
        [exportKey]: false,
      }));
    }
  };

  const openRunDiagnostics = useCallback(
    async (campaignId, run, campaignNameOverride = "") => {
      if (!campaignId || !run?.id) return;
      const camp =
        campaigns.find((item) => String(item.id) === String(campaignId)) || null;
      const resolvedName =
        campaignNameOverride || camp?.campaignName || selectedPipelineCampaign?.campaignName || "";
      setDiagnosticsTarget({ campaignId, run, campaignName: resolvedName });
      setDiagnosticsModalOpen(true);
      setDiagnosticsLoading(true);
      setDiagnosticsError("");
      setDiagnosticsData(null);

      try {
        const data = await campaignApi.getPipelineRunDiagnostics(campaignId, run.id);
        setDiagnosticsData(data);
      } catch (err) {
        setDiagnosticsError(err?.message || "Hata detayları alınamadı.");
      } finally {
        setDiagnosticsLoading(false);
      }
    },
    [campaigns, selectedPipelineCampaign]
  );

  const renderCampaignExportActions = (campaign) => {
    const campaignId = campaign?.id;
    const artifactStatus = getArtifactStatus(campaignId);
    const searchBusy = Boolean(campaignExportBusy[`${campaignId}:search`]);
    const rankedBusy = Boolean(campaignExportBusy[`${campaignId}:ranked`]);
    const latestRunError = campaign?.latestRunError;
    const latestRunId = campaign?.latestRunId;
    const isFailedError =
      campaign?.latestRunStatus === "Failed" || latestRunError?.severity === "error";

    return (
      <>
        <button
          type="button"
          onClick={() => exportSearchCsv(campaignId)}
          disabled={
            pipelineRunning ||
            artifactStatus.checking ||
            searchBusy ||
            !artifactStatus.searchResultsExists
          }
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 disabled:opacity-60"
        >
          {artifactStatus.checking
            ? "Checking search..."
            : searchBusy
            ? "Exporting search CSV..."
            : `Export Search CSV (${artifactStatus.searchResultsTotalCandidates})`}
        </button>
        <button
          type="button"
          onClick={() => exportRankedCsv(campaignId)}
          disabled={
            pipelineRunning ||
            artifactStatus.checking ||
            rankedBusy ||
            !artifactStatus.rankedResultsExists
          }
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 disabled:opacity-60"
        >
          {artifactStatus.checking
            ? "Checking ranked..."
            : rankedBusy
            ? "Exporting ranked CSV..."
            : "Export Ranked CSV"}
        </button>
        {latestRunError && latestRunId && (
          <button
            type="button"
            onClick={() =>
              openRunDiagnostics(
                campaignId,
                {
                  id: latestRunId,
                  status: campaign.latestRunStatus,
                  error_summary: latestRunError,
                },
                campaign.campaignName
              )
            }
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition ${
              isFailedError
                ? "border-red-300 bg-red-50 text-red-700 hover:bg-red-100"
                : "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
            }`}
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{isFailedError ? "Hata Var — Gör" : "Uyarı — Gör"}</span>
          </button>
        )}
      </>
    );
  };

  const changeDashboardCampaign = (campaign) => {
    setDashboardCampaignId(String(campaign.id));
    setDashboardSelectedVersion("");
    setDashboardPage(1);
  };

  const openCampaignExplorer = (campaign) => {
    setDashboardCampaignId(String(campaign.id));
    setDashboardSelectedVersion("");
    setDashboardPage(1);
    setView("dashboard");
  };

  const openDeleteCampaignModal = (campaign) => {
    setDeleteError("");
    setCampaignToDelete(campaign);
  };

  const closeDeleteCampaignModal = () => {
    if (deleteBusy) {
      return;
    }

    setDeleteError("");
    setCampaignToDelete(null);
  };

  const confirmDeleteCampaign = async () => {
    if (!campaignToDelete) {
      return;
    }

    const campaign = campaignToDelete;
    const campaignName = campaign?.campaignName || "this campaign";
    setApiError("");
    setDeleteError("");
    setDeleteBusy(true);

    try {
      await campaignApi.remove(campaign.id);

      if (String(dashboardCampaignId) === String(campaign.id)) {
        setDashboardCampaignId("");
        setDashboardCandidates([]);
      }

      if (String(pipelineCampaignId) === String(campaign.id)) {
        setPipelineCampaignId("");
        setPipelineRuns([]);
        setRankings([]);
      }

      if (selectedCampaign?.id === campaign.id) {
        setSelectedCampaign(null);
      }

      if (editingCampaign?.id === campaign.id) {
        setEditingCampaign(null);
      }

      await Promise.all([loadCampaigns(), loadCandidates(), loadSkills()]);
      setPipelineMessage(`Campaign ${campaignName} deleted successfully.`);
      setCampaignToDelete(null);
      setView("campaigns");
    } catch (error) {
      setDeleteError(error.message || "Could not delete campaign.");
      setApiError(error.message || "Could not delete campaign.");
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleSelectView = (nextView) => {
    setShowCreate(false);
    setView(nextView);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="mx-auto flex gap-6 p-6">
        <Sidebar view={showCreate ? "" : view} setView={handleSelectView} />

        <main className="flex-1">
          <AppHeader
            onCreateCampaign={openCreateCampaign}
            onRefreshCandidates={refreshCandidates}
            refreshing={refreshing}
            currentUser={currentUser}
            onSignOut={onSignOut}
          />

          <div className="mb-6 flex flex-wrap gap-2 rounded-lg bg-white p-3 shadow-sm ring-1 ring-slate-200 lg:hidden">
            {[
              ["dashboard", "Dashboard"],
              ["pipeline", "Pipeline"],
              ["campaigns", "Campaigns"],
              ["active", "Active"],
              ["past", "Past"],
              ["database", "Candidates"],
              ["settings", "Settings"],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => handleSelectView(id)}
                className={`rounded-xl px-3 py-2 text-xs font-medium ${
                  !showCreate && view === id
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-700"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {loading && (
            <Card className="mb-6 p-5">
              <p className="text-sm text-slate-500">Loading data from backend...</p>
            </Card>
          )}

          {apiError && (
            <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
              {apiError}
            </div>
          )}

          {showCreate && (
            <PipelineCampaignCreateForm
              form={createForm}
              onChange={updateCreateForm}
              onLocationChange={updateCreateLocation}
              onAddLocation={addCreateLocation}
              onRemoveLocation={removeCreateLocation}
              onSave={createCampaign}
              onClose={() => setShowCreate(false)}
              onOpenSettings={() => {
                setShowCreate(false);
                setView("settings");
              }}
              error={createError}
              saving={createBusy}
              templates={campaignTemplates}
              onUseTemplate={applyCampaignTemplate}
            />
          )}

          {view === "dashboard" && (
            <section className="space-y-6">
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <KPI icon={Icons.Briefcase} label="Total Campaigns" value={campaigns.length} sub="Active, past and draft" />
                <KPI icon={Icons.Clock} label="Active Campaigns" value={activeCampaigns.length} sub="Currently sourcing" />
                <KPI icon={Icons.Users} label="Candidates" value={candidates.length} sub="Database-wide" />
                <KPI
                  icon={Icons.Check}
                  label="Shortlisted"
                  value={candidates.filter((candidate) => candidate.status === "Shortlisted").length}
                  sub="Ready for review"
                />
              </div>

              <div className="grid gap-6 xl:grid-cols-2">
                <CampaignPanel
                  title="Active Campaigns"
                  campaigns={activeCampaigns}
                  onOpenCampaign={changeDashboardCampaign}
                  onEditCampaign={openEditCampaign}
                  onDeleteCampaign={openDeleteCampaignModal}
                  renderExtraActions={renderCampaignExportActions}
                />

                <div>
                  {dashboardLoadingCandidates ? (
                    <Card className="p-5">
                      <p className="text-sm text-slate-500">Loading candidates...</p>
                    </Card>
                  ) : (
                    <CandidatePanel
                      title={`Candidates for ${selectedDashboardCampaign?.campaignName || "Selected Campaign"}`}
                      subtitle={
                        dashboardSelectedVersion
                          ? `Viewing historical results for version v${dashboardSelectedVersion}`
                          : "Campaign-scoped ranked candidates"
                      }
                      candidates={dashboardCandidates}
                      onOpenCandidate={setSelectedCandidate}
                      onEditCandidate={setEditingCandidate}
                      page={dashboardPage}
                      totalPages={dashboardTotalPages}
                      onPageChange={setDashboardPage}
                      headerExtra={
                        dashboardConfigVersions.length > 0 ? (
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-medium text-slate-500">Version:</span>
                            <select
                              value={dashboardSelectedVersion}
                              onChange={(event) => {
                                setDashboardSelectedVersion(event.target.value);
                                setDashboardPage(1);
                              }}
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
                            >
                              <option value="">Latest (Active DB)</option>
                              {dashboardConfigVersions.map((ver) => (
                                <option key={ver.id} value={ver.versionNumber}>
                                  v{ver.versionNumber}
                                  {ver.isCurrent ? " (Current)" : ""}
                                  {typeof ver.rankedCandidates === "number"
                                    ? ` • ${ver.rankedCandidates} ranked`
                                    : ver.hasResults
                                      ? " • has results"
                                      : " • no runs"}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : null
                      }
                      headerAction={
                        selectedDashboardCampaign && dashboardCandidates.length > 0 ? (
                          <a
                            href={`${API_BASE_URL}/campaigns/${selectedDashboardCampaign.id}/export/excel?${
                              dashboardSelectedVersion
                                ? `version_number=${encodeURIComponent(dashboardSelectedVersion)}&`
                                : ""
                            }token=${encodeURIComponent(
                              localStorage.getItem("hr_auth_token") || ""
                            )}`}
                            className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Download Excel{dashboardSelectedVersion ? ` (v${dashboardSelectedVersion})` : ""}
                          </a>
                        ) : null
                      }
                    />
                  )}
                </div>
              </div>
            </section>
          )}

          {view === "pipeline" && (
            <section className="space-y-6">
              <Card className="p-5">
                <div className="mb-4">
                  <h3 className="text-base font-semibold text-slate-900">Pipeline Run Control</h3>
                  <p className="text-sm text-slate-500">
                    Campaign inputs are saved in create form. Run and monitor pipeline from here.
                  </p>
                </div>

                <label className="block text-sm">
                  <span className="mb-1 block font-medium text-slate-700">Campaign</span>
                  <select
                    value={pipelineCampaignId}
                    onChange={(event) => setPipelineCampaignId(event.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-indigo-600"
                  >
                    <option value="">Select campaign</option>
                    {campaigns.map((campaign) => (
                      <option key={campaign.id} value={campaign.id}>
                        {campaign.campaignCode} - {campaign.campaignName}
                      </option>
                    ))}
                  </select>
                </label>

                {pipelineCampaignId && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={openConfigEdit}
                      disabled={pipelineRunning || !currentConfigVersion}
                      className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Edit Config{currentConfigVersion ? ` (v${currentConfigVersion.versionNumber})` : ""}
                    </button>
                    {pipelineRunning && (
                      <span className="text-xs text-amber-700">
                        Config is locked while a pipeline run is in progress.
                      </span>
                    )}
                  </div>
                )}

                {pipelineCampaignId && !pipelineRunning && pipelineRuns.length === 0 && (
                  <div className="mt-4 flex items-start gap-2 rounded-lg border-2 border-amber-400 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      This campaign hasn't been searched yet — saving the config does not start
                      the search. Click <strong>"Run Pipeline"</strong> below to find candidates.
                    </span>
                  </div>
                )}

                <PipelineRunStatus
                  run={bannerPipelineRun}
                  onInspectError={(run) => openRunDiagnostics(pipelineCampaignId, run)}
                />

                {pipelineError && (
                  <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    {pipelineError}
                  </div>
                )}

                {pipelineMessage && (
                  <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
                    {pipelineMessage}
                  </div>
                )}

                <label className="mt-4 block text-sm">
                  <span className="mb-1 block font-medium text-slate-700">Max candidates for filter + rank (optional)</span>
                  <input
                    type="number"
                    min={1}
                    value={pipelineMaxCandidates}
                    placeholder="Default: 100"
                    onChange={(event) => setPipelineMaxCandidates(event.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-indigo-600"
                  />
                  <p className="mt-1 text-xs text-slate-500">
                    Maximum number of candidates to review and rank (default 100). Higher numbers cost proportionally more LLM usage; leave blank for the default.
                  </p>
                </label>

                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => runPipeline("full")}
                    disabled={pipelineBusy || !pipelineCampaignId || pipelineRunning}
                    className={`rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60 ${
                      pipelineCampaignId && !pipelineRunning && pipelineRuns.length === 0
                        ? "ring-4 ring-indigo-300 animate-pulse"
                        : ""
                    }`}
                  >
                    {pipelineBusy ? "Working..." : "Run Campaign"}
                  </button>

                  <button
                    type="button"
                    onClick={() => runPipeline("search")}
                    disabled={pipelineBusy || !pipelineCampaignId || pipelineRunning}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 disabled:opacity-60"
                  >
                    Run Search Only
                  </button>

                  <button
                    type="button"
                    onClick={() => runPipeline("rank")}
                    disabled={pipelineBusy || !pipelineCampaignId || pipelineRunning}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 disabled:opacity-60"
                  >
                    Run Rank Only
                  </button>
                </div>
              </Card>

              {usageSummary?.exists && (
                <Card className="p-5">
                  <h3 className="text-base font-semibold text-slate-900">LLM Usage (Most Recent Run)</h3>
                  <p className="mb-4 text-sm text-slate-500">
                    Cost and token usage for the last pipeline run of this campaign.
                  </p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-lg bg-slate-50 p-3">
                      <p className="text-xs text-slate-500">Cost</p>
                      <p className="text-lg font-semibold text-slate-900">
                        ${(usageSummary.cost_usd || 0).toFixed(2)}
                      </p>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <p className="text-xs text-slate-500">Model Calls</p>
                      <p className="text-lg font-semibold text-slate-900">{usageSummary.calls || 0}</p>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <p className="text-xs text-slate-500">Tokens (in/out)</p>
                      <p className="text-lg font-semibold text-slate-900">
                        {(usageSummary.input_tokens || 0).toLocaleString()} / {(usageSummary.output_tokens || 0).toLocaleString()}
                      </p>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <p className="text-xs text-slate-500">Errors</p>
                      <p className="text-lg font-semibold text-slate-900">{usageSummary.errors || 0}</p>
                    </div>
                  </div>
                </Card>
              )}

              <PipelineConfigVersionList versions={configVersions} loading={configVersionsLoading} />

              <Card className="p-5">
                <h3 className="text-base font-semibold text-slate-900">Run Timeline</h3>
                <p className="mb-4 text-sm text-slate-500">Latest pipeline operations for selected campaign.</p>
                <div className="space-y-2">
                  {pipelineRuns.map((run) => (
                    <div key={run.id} className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <p className="font-medium text-slate-800">#{run.id} {run.run_type} - {run.status}</p>
                        <p className="text-slate-500">{run.started_at}</p>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">Command: {run.command || "-"}</p>
                      {run.accepted_candidates !== null && run.accepted_candidates !== undefined && (
                        <p className="mt-1 text-xs text-slate-600">
                          Accepted after AI review: {run.accepted_candidates}
                        </p>
                      )}
                      {run.ranked_candidates !== null && run.ranked_candidates !== undefined && (
                        <p className="mt-1 text-xs text-slate-600">
                          Ranked candidates: {run.ranked_candidates}
                        </p>
                      )}
                      {(run.status === "Failed" || run.error_summary || run.error_message) && (
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50/70 px-3 py-2">
                          <p className="text-xs font-medium text-red-700">
                            {run.error_summary?.message_tr ||
                              "Kampanya çalışırken bir hata oluştu."}
                          </p>
                          <button
                            type="button"
                            onClick={() => openRunDiagnostics(pipelineCampaignId, run)}
                            className="shrink-0 rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
                          >
                            Hata Detayını Gör
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                  {pipelineRuns.length === 0 && <p className="text-sm text-slate-500">No runs yet.</p>}
                </div>
              </Card>
            </section>
          )}

          {view === "campaigns" && (
            <CampaignPanel
              title="All Campaigns"
              campaigns={campaigns}
              full
              onOpenCampaign={openCampaignExplorer}
              onViewDetails={setSelectedCampaign}
              onEditCampaign={openEditCampaign}
              onDeleteCampaign={openDeleteCampaignModal}
              renderExtraActions={renderCampaignExportActions}
            />
          )}

          {view === "active" && (
            <CampaignPanel
              title="Active Campaigns"
              campaigns={activeCampaigns}
              full
              onOpenCampaign={openCampaignExplorer}
              onViewDetails={setSelectedCampaign}
              onEditCampaign={openEditCampaign}
              onDeleteCampaign={openDeleteCampaignModal}
              renderExtraActions={renderCampaignExportActions}
            />
          )}

          {view === "past" && (
            <CampaignPanel
              title="Past Campaigns"
              campaigns={pastCampaigns}
              full
              onOpenCampaign={openCampaignExplorer}
              onViewDetails={setSelectedCampaign}
              onEditCampaign={openEditCampaign}
              onDeleteCampaign={openDeleteCampaignModal}
              renderExtraActions={renderCampaignExportActions}
            />
          )}

          {view === "database" && (
            <section className="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
              <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">All Candidates Database</h3>
                  <p className="text-sm text-slate-500">Search, filter, and review candidate profiles.</p>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search candidates..."
                    className="w-full rounded-lg border border-slate-300 py-2.5 px-4 text-sm outline-none focus:border-indigo-600 sm:w-64"
                  />

                  <select
                    value={statusFilter}
                    onChange={(event) => setStatusFilter(event.target.value)}
                    className="rounded-lg border border-slate-300 py-2.5 px-4 text-sm outline-none focus:border-indigo-600"
                  >
                    {["All", "New", "Reviewed", "Contacted", "Shortlisted", "Rejected"].map((status) => (
                      <option key={status}>{status}</option>
                    ))}
                  </select>

                  <Button
                    variant="outline"
                    onClick={() => setView("settings")}
                    className="whitespace-nowrap"
                  >
                    Contacted List (Excel)
                  </Button>
                </div>
              </div>

              <ErrorBoundary title="Candidates database failed to load">
                <CandidatePanel
                  candidates={filteredCandidates}
                  full
                  onOpenCandidate={setSelectedCandidate}
                  onEditCandidate={setEditingCandidate}
                />
              </ErrorBoundary>
            </section>
          )}

          {view === "settings" && <PlatformSettingsPanel />}
        </main>
      </div>

      <CampaignDetailModal
        campaign={selectedCampaign}
        onClose={() => setSelectedCampaign(null)}
        onEdit={openEditCampaign}
      />

      <CampaignEditModal
        campaign={editingCampaign}
        formHook={editFormHook}
        pipelineConfig={editingPipelineConfig}
        onPipelineConfigChange={updateEditingPipelineConfig}
        onLocationChange={updateEditingLocation}
        onAddLocation={addEditingLocation}
        onRemoveLocation={removeEditingLocation}
        pipelineConfigLoading={editingPipelineConfigLoading}
        saving={editSaving}
        skillSuggestions={skillSuggestions}
        onClose={() => {
          setEditingCampaign(null);
          setEditingPipelineConfig(null);
        }}
        onSave={updateCampaign}
      />

      <CampaignDeleteModal
        campaign={campaignToDelete}
        deleting={deleteBusy}
        error={deleteError}
        onCancel={closeDeleteCampaignModal}
        onConfirm={confirmDeleteCampaign}
      />

      <CandidateDetailModal
        candidate={selectedCandidate}
        scoringExplainer={scoringExplainer}
        onClose={() => setSelectedCandidate(null)}
        onEdit={(candidate) => {
          setSelectedCandidate(null);
          setEditingCandidate(candidate);
        }}
      />

      <CandidateEditModal
        candidate={editingCandidate}
        onClose={() => setEditingCandidate(null)}
        onSave={updateCandidate}
      />

      <PipelineConfigEditModal
        initialConfig={configEditOpen ? currentConfigVersion : null}
        willCreateNewVersion={Boolean(currentConfigVersion?.hasResults)}
        onClose={closeConfigEdit}
        onSave={saveConfigEdit}
        saving={configEditBusy}
        error={configEditError}
      />

      <PipelineErrorModal
        open={diagnosticsModalOpen}
        onClose={() => setDiagnosticsModalOpen(false)}
        campaignName={diagnosticsTarget?.campaignName || ""}
        run={diagnosticsTarget?.run || null}
        diagnostics={diagnosticsData}
        loading={diagnosticsLoading}
        error={diagnosticsError}
        isAdmin={currentUser?.role === "admin"}
        onRefresh={
          diagnosticsTarget
            ? () =>
                openRunDiagnostics(
                  diagnosticsTarget.campaignId,
                  diagnosticsTarget.run,
                  diagnosticsTarget.campaignName
                )
            : null
        }
      />
    </div>
  );
}

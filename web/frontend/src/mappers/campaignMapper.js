export function mapCampaignFromApi(campaign) {
  return {
    id: campaign.id,
    createdByName: campaign.created_by_name,
    updatedByName: campaign.updated_by_name,
    campaignCode: campaign.campaign_code,
    campaignName: campaign.campaign_name,
    location: campaign.location,
    positionName: campaign.position_name,
    experience: campaign.experience,
    sampleCvName: campaign.sample_cv_filename,
    desiredSkills: (campaign.desired_skills || "")
      .split(",")
      .map((skill) => skill.trim())
      .filter(Boolean),
    targetProfiles: campaign.target_profiles || 0,
    status: campaign.status,
    owner: campaign.owner,
    createdAt: campaign.created_at?.slice(0, 10),
    updatedAt: campaign.updated_at,
    candidates: campaign.candidate_count || 0,
    shortlisted: campaign.shortlisted_count || 0,
    latestRunId: campaign.latest_run_id || null,
    latestRunStatus: campaign.latest_run_status || null,
    latestRunError: campaign.latest_run_error || null,
  };
}

export function campaignToFormData(campaignForm, selectedSkills) {
  const formData = new FormData();

  formData.append("campaign_name", campaignForm.campaignName);
  formData.append("location", campaignForm.location);
  formData.append("position_name", campaignForm.positionName);
  formData.append("experience", campaignForm.experience);
  formData.append("desired_skills", selectedSkills.join(", "));
  formData.append("target_profiles", campaignForm.targetProfiles);
  formData.append("status", campaignForm.status || "Active");

  if (campaignForm.sampleCvFile) {
    formData.append("sample_cv", campaignForm.sampleCvFile);
  }

  return formData;
}

export function campaignToEditForm(campaign) {
  return {
    campaignName: campaign.campaignName || "",
    location: campaign.location || "",
    positionName: campaign.positionName || "",
    desiredSkillsText: (campaign.desiredSkills || []).join(", "),
    experience: campaign.experience || "3-5",
    sampleCvFile: null,
    targetProfiles: campaign.targetProfiles || 25,
    status: campaign.status || "Active",
  };
}

export function mapConfigVersionFromApi(version) {
  return {
    id: version.id,
    versionNumber: version.version_number,
    isCurrent: Boolean(version.is_current),
    hasResults: Boolean(version.has_results),
    pipelineName: version.pipeline_name,
    pipelineDescription: version.pipeline_description || "",
    locations: Array.isArray(version.locations) ? version.locations : [],
    platforms: Array.isArray(version.platforms) ? version.platforms : [],
    activityDays: Number(version.activity_days || 180),
    requireTurkishEligibility: Boolean(version.require_turkish_eligibility),
    jobDescription: version.job_description || "",
    filterCriteria: version.filter_criteria || "",
    pipelineDir: version.pipeline_dir,
    acceptedCandidates: version.accepted_candidates,
    rankedCandidates: version.ranked_candidates,
    createdAt: version.created_at?.slice(0, 10),
  };
}

export function mapCampaignTemplateFromApi(template) {
  return {
    id: template.id,
    templateName: template.template_name,
    pipelineDescription: template.pipeline_description || "",
    locations: Array.isArray(template.locations) ? template.locations : [],
    platforms: Array.isArray(template.platforms) ? template.platforms : [],
    activityDays: Number(template.activity_days || 180),
    requireTurkishEligibility:
      template.require_turkish_eligibility === undefined ||
      template.require_turkish_eligibility === null
        ? true
        : Boolean(template.require_turkish_eligibility),
    jobDescription: template.job_description || "",
    filterCriteria: template.filter_criteria || "",
    sourceCampaignId: template.source_campaign_id || null,
    sourceCampaignName: template.source_campaign_name || null,
    sourceCampaignCode: template.source_campaign_code || null,
    createdAt: template.created_at?.slice(0, 10),
  };
}
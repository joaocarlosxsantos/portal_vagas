"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Circle,
  Download,
  FileText,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import { useT } from "@/i18n/client";
import { profileApiClient } from "@/lib/client/profile-api";
import { parseProfileText } from "@/services/profile/parser";
import { DELETE_DATA_CONFIRMATION_WORD } from "@/services/profile/data-schemas";
import {
  EMPTY_PROFILE,
  PROFILE_LIMITS,
  profileInputSchema,
  type ProfileCertification,
  type ProfileEducation,
  type ProfileExperience,
  type ProfileInput,
  type ProfileProject,
} from "@/services/profile/schemas";
import { computeProfileStrength } from "@/services/profile/strength";
import { AiCredentialsSection } from "@/components/profile/ai-credentials-section";

interface ProfileClientProps {
  userName: string;
  userEmail: string;
  aiFeaturesEnabled?: boolean;
}

function linesToArray(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function arrayToLines(items: readonly string[] | undefined): string {
  return items && items.length > 0 ? items.join("\n") : "";
}

export function ProfileClient({
  userName,
  userEmail,
  aiFeaturesEnabled = false,
}: ProfileClientProps) {
  const t = useT();
  const [profile, setProfile] = useState<ProfileInput>(EMPTY_PROFILE);
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importMessage, setImportMessage] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  const [newSkillName, setNewSkillName] = useState("");
  const [newSkillYears, setNewSkillYears] = useState("");
  const [newLangName, setNewLangName] = useState("");
  const [newLangLevel, setNewLangLevel] = useState("");

  const [exportingData, setExportingData] = useState(false);
  const [deletingData, setDeletingData] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleteDialogError, setDeleteDialogError] = useState<string | null>(null);
  const [dataStatus, setDataStatus] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);
  const deleteDialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = deleteDialogRef.current;
    if (!dialog) {
      return;
    }
    if (deleteDialogOpen && !dialog.open) {
      dialog.showModal();
    } else if (!deleteDialogOpen && dialog.open) {
      dialog.close();
    }
  }, [deleteDialogOpen]);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setLoadError(null);
      const res = await profileApiClient.getProfile();
      if (!active) {
        return;
      }
      if (!res.ok) {
        if (res.status === 401) {
          setUnauthorized(true);
        } else {
          setLoadError(res.message || t("profile.loadError"));
        }
        setLoading(false);
        return;
      }

      const loaded = res.data.profile;
      setProfile({
        headline: loaded.headline,
        summary: loaded.summary,
        location: loaded.location,
        links: loaded.links ?? {},
        skills: loaded.skills ?? [],
        languages: loaded.languages ?? [],
        experiences: loaded.experiences ?? [],
        education: loaded.education ?? [],
        projects: loaded.projects ?? [],
        certifications: loaded.certifications ?? [],
      });
      setLoading(false);
    }
    void load();
    return () => {
      active = false;
    };
  }, [t]);

  const strength = computeProfileStrength(profile);

  function handleImport() {
    if (!importText.trim()) {
      setImportMessage({
        kind: "error",
        message: t("profile.importEmptyError"),
      });
      return;
    }
    const parsed = parseProfileText(importText);
    setProfile(parsed);
    setSaveStatus(null);
    setImportMessage({
      kind: "success",
      message: t("profile.importDoneStatus"),
    });
  }

  function handleAddSkill() {
    const name = newSkillName.trim().slice(0, PROFILE_LIMITS.skillNameMax);
    if (!name || profile.skills.length >= PROFILE_LIMITS.skillsMaxItems) {
      return;
    }
    const parsedYears =
      newSkillYears.trim().length > 0
        ? Number.parseInt(newSkillYears.trim(), 10)
        : null;
    const years =
      parsedYears !== null &&
      Number.isFinite(parsedYears) &&
      parsedYears >= 0 &&
      parsedYears <= PROFILE_LIMITS.skillYearsMax
        ? parsedYears
        : null;

    setProfile((prev) => ({
      ...prev,
      skills: [...prev.skills, { name, years }],
    }));
    setNewSkillName("");
    setNewSkillYears("");
  }

  function handleRemoveSkill(index: number) {
    setProfile((prev) => ({
      ...prev,
      skills: prev.skills.filter((_, idx) => idx !== index),
    }));
  }

  function handleAddLanguage() {
    const name = newLangName.trim().slice(0, PROFILE_LIMITS.languageNameMax);
    if (!name || profile.languages.length >= PROFILE_LIMITS.languagesMaxItems) {
      return;
    }
    const level = newLangLevel.trim().slice(0, PROFILE_LIMITS.languageLevelMax);
    setProfile((prev) => ({
      ...prev,
      languages: [...prev.languages, { name, level }],
    }));
    setNewLangName("");
    setNewLangLevel("");
  }

  function handleRemoveLanguage(index: number) {
    setProfile((prev) => ({
      ...prev,
      languages: prev.languages.filter((_, idx) => idx !== index),
    }));
  }

  function handleAddExperience() {
    if (profile.experiences.length >= PROFILE_LIMITS.experiencesMaxItems) {
      return;
    }
    const blank: ProfileExperience = {
      company: "",
      role: "",
      startDate: "",
      endDate: null,
      current: false,
      description: "",
      bullets: [],
    };
    setProfile((prev) => ({
      ...prev,
      experiences: [...prev.experiences, blank],
    }));
  }

  function updateExperience(
    index: number,
    patch: Partial<ProfileExperience>
  ) {
    setProfile((prev) => ({
      ...prev,
      experiences: prev.experiences.map((item, idx) =>
        idx === index ? { ...item, ...patch } : item
      ),
    }));
  }

  function removeExperience(index: number) {
    setProfile((prev) => ({
      ...prev,
      experiences: prev.experiences.filter((_, idx) => idx !== index),
    }));
  }

  function handleAddEducation() {
    if (profile.education.length >= PROFILE_LIMITS.educationMaxItems) {
      return;
    }
    const blank: ProfileEducation = {
      institution: "",
      degree: "",
      field: "",
      startDate: "",
      endDate: null,
    };
    setProfile((prev) => ({
      ...prev,
      education: [...prev.education, blank],
    }));
  }

  function updateEducation(index: number, patch: Partial<ProfileEducation>) {
    setProfile((prev) => ({
      ...prev,
      education: prev.education.map((item, idx) =>
        idx === index ? { ...item, ...patch } : item
      ),
    }));
  }

  function removeEducation(index: number) {
    setProfile((prev) => ({
      ...prev,
      education: prev.education.filter((_, idx) => idx !== index),
    }));
  }

  function handleAddProject() {
    if (profile.projects.length >= PROFILE_LIMITS.projectsMaxItems) {
      return;
    }
    const blank: ProfileProject = {
      name: "",
      url: undefined,
      description: "",
      highlights: [],
    };
    setProfile((prev) => ({
      ...prev,
      projects: [...prev.projects, blank],
    }));
  }

  function updateProject(index: number, patch: Partial<ProfileProject>) {
    setProfile((prev) => ({
      ...prev,
      projects: prev.projects.map((item, idx) =>
        idx === index ? { ...item, ...patch } : item
      ),
    }));
  }

  function removeProject(index: number) {
    setProfile((prev) => ({
      ...prev,
      projects: prev.projects.filter((_, idx) => idx !== index),
    }));
  }

  function handleAddCertification() {
    if (
      profile.certifications.length >= PROFILE_LIMITS.certificationsMaxItems
    ) {
      return;
    }
    const blank: ProfileCertification = {
      name: "",
      issuer: "",
      year: "",
    };
    setProfile((prev) => ({
      ...prev,
      certifications: [...prev.certifications, blank],
    }));
  }

  function updateCertification(
    index: number,
    patch: Partial<ProfileCertification>
  ) {
    setProfile((prev) => ({
      ...prev,
      certifications: prev.certifications.map((item, idx) =>
        idx === index ? { ...item, ...patch } : item
      ),
    }));
  }

  function removeCertification(index: number) {
    setProfile((prev) => ({
      ...prev,
      certifications: prev.certifications.filter((_, idx) => idx !== index),
    }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) {
      return;
    }
    setSaveStatus(null);

    const validated = profileInputSchema.safeParse(profile);
    if (!validated.success) {
      const firstMsg = validated.error.issues[0]?.message;
      setSaveStatus({
        kind: "error",
        message: firstMsg || t("profile.saveError"),
      });
      return;
    }

    setSaving(true);
    const res = await profileApiClient.saveProfile(validated.data);
    setSaving(false);

    if (!res.ok) {
      if (res.status === 401) {
        setUnauthorized(true);
        return;
      }
      setSaveStatus({
        kind: "error",
        message: res.message || t("profile.saveError"),
      });
      return;
    }

    const saved = res.data.profile;
    setProfile({
      headline: saved.headline,
      summary: saved.summary,
      location: saved.location,
      links: saved.links ?? {},
      skills: saved.skills ?? [],
      languages: saved.languages ?? [],
      experiences: saved.experiences ?? [],
      education: saved.education ?? [],
      projects: saved.projects ?? [],
      certifications: saved.certifications ?? [],
    });
    setSaveStatus({
      kind: "success",
      message: t("profile.saveSuccess"),
    });
  }

  return (
    <main id="conteudo-principal" className="portal-page-main">
      <div className="container">
        <div className="portal-page-header">
          <div>
            <h1 className="portal-page-title">{t("profile.title")}</h1>
            <p className="portal-page-subtitle">{t("profile.subtitle")}</p>
          </div>
          <div className="portal-user-badge" aria-label={userName}>
            <span className="portal-user-name">{userName}</span>
            <span className="portal-user-email">{userEmail}</span>
          </div>
        </div>

        {loading ? (
          <div
            className="profile-skeleton-stack"
            role="status"
            aria-busy="true"
            aria-label={t("profile.loadingAria")}
          >
            <span className="visually-hidden">{t("profile.loadingText")}</span>
            <div className="t-skel" data-state="loading">
              <div className="t-skel-skeleton is-pulsing" aria-hidden="true">
                <div className="t-skel-bar t-skel-bar--title" />
                <div className="t-skel-bar t-skel-bar--meta" />
              </div>
            </div>
          </div>
        ) : unauthorized ? (
          <div className="empty-state-panel" role="alert">
            <p>{t("profile.loadError")}</p>
            <Link
              href="/entrar?next=/perfil"
              className="portal-btn portal-btn--primary"
            >
              {t("profile.loginAgain")}
            </Link>
          </div>
        ) : loadError ? (
          <div className="empty-state-panel" role="alert">
            <p>{loadError}</p>
          </div>
        ) : (
          <div className="profile-layout">
            {/* Strength Meter & Importer Toolbar */}
            <section
              className="profile-card profile-strength-card"
              aria-labelledby="profile-strength-heading"
            >
              <div className="profile-strength-top">
                <div>
                  <h2
                    id="profile-strength-heading"
                    className="profile-card-title"
                  >
                    {t("profile.strengthTitle")}
                  </h2>
                  <p className="profile-card-desc">
                    {t("profile.strengthDescription")}
                  </p>
                </div>
                <span
                  className="profile-strength-score"
                  data-testid="profile-strength-score"
                >
                  {t("profile.strengthScore", {
                    score: String(strength.score),
                  })}
                </span>
              </div>

              <div
                className="profile-strength-bar"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={strength.score}
                aria-label={t("profile.strengthTitle")}
              >
                <div
                  className="profile-strength-fill"
                  style={{ width: `${strength.score}%` }}
                />
              </div>

              <ul className="profile-strength-checks">
                <li data-complete={strength.checks.summary ? "true" : "false"}>
                  {strength.checks.summary ? (
                    <CheckCircle2 size={16} aria-hidden="true" />
                  ) : (
                    <Circle size={16} aria-hidden="true" />
                  )}
                  <span>{t("profile.strengthCheckSummary")}</span>
                </li>
                <li data-complete={strength.checks.skills ? "true" : "false"}>
                  {strength.checks.skills ? (
                    <CheckCircle2 size={16} aria-hidden="true" />
                  ) : (
                    <Circle size={16} aria-hidden="true" />
                  )}
                  <span>{t("profile.strengthCheckSkills")}</span>
                </li>
                <li
                  data-complete={strength.checks.experience ? "true" : "false"}
                >
                  {strength.checks.experience ? (
                    <CheckCircle2 size={16} aria-hidden="true" />
                  ) : (
                    <Circle size={16} aria-hidden="true" />
                  )}
                  <span>{t("profile.strengthCheckExperience")}</span>
                </li>
              </ul>

              <div className="profile-import-toggle-row">
                <button
                  type="button"
                  className="portal-btn portal-btn--secondary"
                  aria-expanded={importOpen}
                  onClick={() => {
                    setImportOpen((prev) => !prev);
                    setImportMessage(null);
                  }}
                >
                  <FileText size={16} aria-hidden="true" />
                  <span>
                    {importOpen
                      ? t("profile.importToggleHide")
                      : t("profile.importToggleShow")}
                  </span>
                </button>
              </div>

              {importOpen && (
                <div className="profile-import-panel">
                  <h3 className="profile-subsection-title">
                    {t("profile.importTitle")}
                  </h3>
                  <p className="profile-card-desc">
                    {t("profile.importDescription")}
                  </p>
                  <label htmlFor="profile-import-textarea" className="profile-label">
                    {t("profile.importLabel")}
                  </label>
                  <textarea
                    id="profile-import-textarea"
                    className="profile-textarea"
                    rows={8}
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                    placeholder={t("profile.importPlaceholder")}
                  />
                  <div className="profile-import-actions">
                    <button
                      type="button"
                      className="portal-btn portal-btn--primary"
                      onClick={handleImport}
                    >
                      {t("profile.importApplyButton")}
                    </button>
                    {importMessage && (
                      <p
                        className={
                          importMessage.kind === "error"
                            ? "profile-feedback profile-feedback--error"
                            : "profile-feedback profile-feedback--success"
                        }
                        role="status"
                      >
                        {importMessage.message}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* Main Profile Form */}
            <form className="profile-form" onSubmit={handleSubmit} noValidate>
              {/* Core Details */}
              <section className="profile-card">
                <h2 className="profile-card-title">
                  {t("profile.basicSectionTitle")}
                </h2>
                <div className="profile-grid-2">
                  <div className="profile-field">
                    <label htmlFor="profile-headline" className="profile-label">
                      {t("profile.headlineLabel")}
                    </label>
                    <input
                      id="profile-headline"
                      type="text"
                      className="profile-input"
                      maxLength={PROFILE_LIMITS.headlineMax}
                      value={profile.headline}
                      onChange={(e) =>
                        setProfile((prev) => ({
                          ...prev,
                          headline: e.target.value,
                        }))
                      }
                      placeholder={t("profile.headlinePlaceholder")}
                    />
                  </div>
                  <div className="profile-field">
                    <label htmlFor="profile-location" className="profile-label">
                      {t("profile.locationLabel")}
                    </label>
                    <input
                      id="profile-location"
                      type="text"
                      className="profile-input"
                      maxLength={PROFILE_LIMITS.locationMax}
                      value={profile.location}
                      onChange={(e) =>
                        setProfile((prev) => ({
                          ...prev,
                          location: e.target.value,
                        }))
                      }
                      placeholder={t("profile.locationPlaceholder")}
                    />
                  </div>
                </div>

                <div className="profile-field">
                  <label htmlFor="profile-summary" className="profile-label">
                    {t("profile.summaryLabel")}
                  </label>
                  <textarea
                    id="profile-summary"
                    className="profile-textarea"
                    rows={4}
                    maxLength={PROFILE_LIMITS.summaryMax}
                    value={profile.summary}
                    onChange={(e) =>
                      setProfile((prev) => ({
                        ...prev,
                        summary: e.target.value,
                      }))
                    }
                    placeholder={t("profile.summaryPlaceholder")}
                  />
                </div>
              </section>

              {/* Links */}
              <section className="profile-card">
                <div className="profile-card-header-row">
                  <h2 className="profile-card-title">
                    {t("profile.linksSectionTitle")}
                  </h2>
                  <span className="profile-hint">{t("profile.httpsHint")}</span>
                </div>
                <div className="profile-grid-3">
                  <div className="profile-field">
                    <label htmlFor="profile-linkedin" className="profile-label">
                      {t("profile.linkedinLabel")}
                    </label>
                    <input
                      id="profile-linkedin"
                      type="url"
                      className="profile-input"
                      maxLength={PROFILE_LIMITS.urlMax}
                      value={profile.links.linkedin ?? ""}
                      onChange={(e) =>
                        setProfile((prev) => ({
                          ...prev,
                          links: { ...prev.links, linkedin: e.target.value },
                        }))
                      }
                      placeholder="https://linkedin.com/in/..."
                    />
                  </div>
                  <div className="profile-field">
                    <label htmlFor="profile-github" className="profile-label">
                      {t("profile.githubLabel")}
                    </label>
                    <input
                      id="profile-github"
                      type="url"
                      className="profile-input"
                      maxLength={PROFILE_LIMITS.urlMax}
                      value={profile.links.github ?? ""}
                      onChange={(e) =>
                        setProfile((prev) => ({
                          ...prev,
                          links: { ...prev.links, github: e.target.value },
                        }))
                      }
                      placeholder="https://github.com/..."
                    />
                  </div>
                  <div className="profile-field">
                    <label htmlFor="profile-website" className="profile-label">
                      {t("profile.websiteLabel")}
                    </label>
                    <input
                      id="profile-website"
                      type="url"
                      className="profile-input"
                      maxLength={PROFILE_LIMITS.urlMax}
                      value={profile.links.website ?? ""}
                      onChange={(e) =>
                        setProfile((prev) => ({
                          ...prev,
                          links: { ...prev.links, website: e.target.value },
                        }))
                      }
                      placeholder="https://..."
                    />
                  </div>
                </div>
              </section>

              {/* Skills & Languages */}
              <div className="profile-grid-2">
                <section className="profile-card">
                  <h2 className="profile-card-title">
                    {t("profile.skillsSectionTitle")}
                  </h2>
                  <div className="profile-inline-add">
                    <input
                      type="text"
                      aria-label={t("profile.skillNamePlaceholder")}
                      className="profile-input"
                      maxLength={PROFILE_LIMITS.skillNameMax}
                      value={newSkillName}
                      onChange={(e) => setNewSkillName(e.target.value)}
                      placeholder={t("profile.skillNamePlaceholder")}
                    />
                    <input
                      type="number"
                      aria-label={t("profile.skillYearsPlaceholder")}
                      className="profile-input profile-input--narrow"
                      min={0}
                      max={PROFILE_LIMITS.skillYearsMax}
                      value={newSkillYears}
                      onChange={(e) => setNewSkillYears(e.target.value)}
                      placeholder={t("profile.skillYearsPlaceholder")}
                    />
                    <button
                      type="button"
                      className="portal-btn portal-btn--secondary"
                      onClick={handleAddSkill}
                    >
                      <Plus size={16} aria-hidden="true" />
                      <span>{t("profile.addSkillButton")}</span>
                    </button>
                  </div>
                  {profile.skills.length === 0 ? (
                    <p className="profile-empty-hint">
                      {t("profile.emptyListHint")}
                    </p>
                  ) : (
                    <ul className="profile-chip-list">
                      {profile.skills.map((skill, idx) => (
                        <li key={`${skill.name}-${idx}`} className="profile-chip">
                          <span>
                            {skill.name}
                            {skill.years !== null && skill.years !== undefined
                              ? ` · ${skill.years}a`
                              : ""}
                          </span>
                          <button
                            type="button"
                            className="profile-chip-remove"
                            aria-label={t("profile.removeSkillAria", {
                              name: skill.name,
                            })}
                            onClick={() => handleRemoveSkill(idx)}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="profile-card">
                  <h2 className="profile-card-title">
                    {t("profile.languagesSectionTitle")}
                  </h2>
                  <div className="profile-inline-add">
                    <input
                      type="text"
                      aria-label={t("profile.languageNamePlaceholder")}
                      className="profile-input"
                      maxLength={PROFILE_LIMITS.languageNameMax}
                      value={newLangName}
                      onChange={(e) => setNewLangName(e.target.value)}
                      placeholder={t("profile.languageNamePlaceholder")}
                    />
                    <input
                      type="text"
                      aria-label={t("profile.languageLevelPlaceholder")}
                      className="profile-input"
                      maxLength={PROFILE_LIMITS.languageLevelMax}
                      value={newLangLevel}
                      onChange={(e) => setNewLangLevel(e.target.value)}
                      placeholder={t("profile.languageLevelPlaceholder")}
                    />
                    <button
                      type="button"
                      className="portal-btn portal-btn--secondary"
                      onClick={handleAddLanguage}
                    >
                      <Plus size={16} aria-hidden="true" />
                      <span>{t("profile.addLanguageButton")}</span>
                    </button>
                  </div>
                  {profile.languages.length === 0 ? (
                    <p className="profile-empty-hint">
                      {t("profile.emptyListHint")}
                    </p>
                  ) : (
                    <ul className="profile-chip-list">
                      {profile.languages.map((lang, idx) => (
                        <li key={`${lang.name}-${idx}`} className="profile-chip">
                          <span>
                            {lang.name}
                            {lang.level ? ` · ${lang.level}` : ""}
                          </span>
                          <button
                            type="button"
                            className="profile-chip-remove"
                            aria-label={t("profile.removeLanguageAria", {
                              name: lang.name,
                            })}
                            onClick={() => handleRemoveLanguage(idx)}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>

              {/* Experiences */}
              <section className="profile-card">
                <div className="profile-card-header-row">
                  <h2 className="profile-card-title">
                    {t("profile.experiencesSectionTitle")}
                  </h2>
                  <button
                    type="button"
                    className="portal-btn portal-btn--secondary"
                    onClick={handleAddExperience}
                  >
                    <Plus size={16} aria-hidden="true" />
                    <span>{t("profile.addExperienceButton")}</span>
                  </button>
                </div>

                {profile.experiences.length === 0 ? (
                  <p className="profile-empty-hint">
                    {t("profile.emptyListHint")}
                  </p>
                ) : (
                  <div className="profile-item-stack">
                    {profile.experiences.map((exp, idx) => (
                      <div key={idx} className="profile-subcard">
                        <div className="profile-grid-2">
                          <div className="profile-field">
                            <label
                              htmlFor={`exp-role-${idx}`}
                              className="profile-label"
                            >
                              {t("profile.expRoleLabel")}
                            </label>
                            <input
                              id={`exp-role-${idx}`}
                              type="text"
                              className="profile-input"
                              maxLength={PROFILE_LIMITS.roleMax}
                              value={exp.role}
                              onChange={(e) =>
                                updateExperience(idx, { role: e.target.value })
                              }
                            />
                          </div>
                          <div className="profile-field">
                            <label
                              htmlFor={`exp-company-${idx}`}
                              className="profile-label"
                            >
                              {t("profile.expCompanyLabel")}
                            </label>
                            <input
                              id={`exp-company-${idx}`}
                              type="text"
                              className="profile-input"
                              maxLength={PROFILE_LIMITS.companyMax}
                              value={exp.company}
                              onChange={(e) =>
                                updateExperience(idx, {
                                  company: e.target.value,
                                })
                              }
                            />
                          </div>
                        </div>

                        <div className="profile-grid-3">
                          <div className="profile-field">
                            <label
                              htmlFor={`exp-start-${idx}`}
                              className="profile-label"
                            >
                              {t("profile.expStartLabel")}
                            </label>
                            <input
                              id={`exp-start-${idx}`}
                              type="text"
                              className="profile-input"
                              maxLength={PROFILE_LIMITS.dateLabelMax}
                              value={exp.startDate}
                              onChange={(e) =>
                                updateExperience(idx, {
                                  startDate: e.target.value,
                                })
                              }
                              placeholder="2022-01"
                            />
                          </div>
                          <div className="profile-field">
                            <label
                              htmlFor={`exp-end-${idx}`}
                              className="profile-label"
                            >
                              {t("profile.expEndLabel")}
                            </label>
                            <input
                              id={`exp-end-${idx}`}
                              type="text"
                              className="profile-input"
                              maxLength={PROFILE_LIMITS.dateLabelMax}
                              disabled={Boolean(exp.current)}
                              value={exp.endDate ?? ""}
                              onChange={(e) =>
                                updateExperience(idx, {
                                  endDate: e.target.value || null,
                                })
                              }
                              placeholder="2024-12"
                            />
                          </div>
                          <div className="profile-checkbox-wrap">
                            <label className="profile-checkbox-label">
                              <input
                                type="checkbox"
                                checked={Boolean(exp.current)}
                                onChange={(e) =>
                                  updateExperience(idx, {
                                    current: e.target.checked,
                                    endDate: e.target.checked
                                      ? null
                                      : exp.endDate,
                                  })
                                }
                              />
                              <span>{t("profile.expCurrentLabel")}</span>
                            </label>
                          </div>
                        </div>

                        <div className="profile-field">
                          <label
                            htmlFor={`exp-desc-${idx}`}
                            className="profile-label"
                          >
                            {t("profile.expDescriptionLabel")}
                          </label>
                          <textarea
                            id={`exp-desc-${idx}`}
                            className="profile-textarea"
                            rows={2}
                            maxLength={PROFILE_LIMITS.experienceDescriptionMax}
                            value={exp.description}
                            onChange={(e) =>
                              updateExperience(idx, {
                                description: e.target.value,
                              })
                            }
                          />
                        </div>

                        <div className="profile-field">
                          <label
                            htmlFor={`exp-bullets-${idx}`}
                            className="profile-label"
                          >
                            {t("profile.expBulletsLabel")}
                          </label>
                          <textarea
                            id={`exp-bullets-${idx}`}
                            className="profile-textarea"
                            rows={3}
                            value={arrayToLines(exp.bullets)}
                            onChange={(e) =>
                              updateExperience(idx, {
                                bullets: linesToArray(e.target.value).slice(
                                  0,
                                  PROFILE_LIMITS.experienceBulletsMaxItems
                                ),
                              })
                            }
                          />
                        </div>

                        <div className="profile-subcard-actions">
                          <button
                            type="button"
                            className="portal-btn portal-btn--secondary"
                            onClick={() => removeExperience(idx)}
                          >
                            <Trash2 size={15} aria-hidden="true" />
                            <span>{t("profile.removeExperienceButton")}</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Education */}
              <section className="profile-card">
                <div className="profile-card-header-row">
                  <h2 className="profile-card-title">
                    {t("profile.educationSectionTitle")}
                  </h2>
                  <button
                    type="button"
                    className="portal-btn portal-btn--secondary"
                    onClick={handleAddEducation}
                  >
                    <Plus size={16} aria-hidden="true" />
                    <span>{t("profile.addEducationButton")}</span>
                  </button>
                </div>

                {profile.education.length === 0 ? (
                  <p className="profile-empty-hint">
                    {t("profile.emptyListHint")}
                  </p>
                ) : (
                  <div className="profile-item-stack">
                    {profile.education.map((edu, idx) => (
                      <div key={idx} className="profile-subcard">
                        <div className="profile-grid-2">
                          <div className="profile-field">
                            <label
                              htmlFor={`edu-inst-${idx}`}
                              className="profile-label"
                            >
                              {t("profile.eduInstitutionLabel")}
                            </label>
                            <input
                              id={`edu-inst-${idx}`}
                              type="text"
                              className="profile-input"
                              maxLength={PROFILE_LIMITS.institutionMax}
                              value={edu.institution}
                              onChange={(e) =>
                                updateEducation(idx, {
                                  institution: e.target.value,
                                })
                              }
                            />
                          </div>
                          <div className="profile-field">
                            <label
                              htmlFor={`edu-degree-${idx}`}
                              className="profile-label"
                            >
                              {t("profile.eduDegreeLabel")}
                            </label>
                            <input
                              id={`edu-degree-${idx}`}
                              type="text"
                              className="profile-input"
                              maxLength={PROFILE_LIMITS.degreeMax}
                              value={edu.degree}
                              onChange={(e) =>
                                updateEducation(idx, { degree: e.target.value })
                              }
                            />
                          </div>
                        </div>
                        <div className="profile-grid-3">
                          <div className="profile-field">
                            <label
                              htmlFor={`edu-field-${idx}`}
                              className="profile-label"
                            >
                              {t("profile.eduFieldLabel")}
                            </label>
                            <input
                              id={`edu-field-${idx}`}
                              type="text"
                              className="profile-input"
                              maxLength={PROFILE_LIMITS.fieldMax}
                              value={edu.field ?? ""}
                              onChange={(e) =>
                                updateEducation(idx, { field: e.target.value })
                              }
                            />
                          </div>
                          <div className="profile-field">
                            <label
                              htmlFor={`edu-start-${idx}`}
                              className="profile-label"
                            >
                              {t("profile.eduStartLabel")}
                            </label>
                            <input
                              id={`edu-start-${idx}`}
                              type="text"
                              className="profile-input"
                              maxLength={PROFILE_LIMITS.dateLabelMax}
                              value={edu.startDate ?? ""}
                              onChange={(e) =>
                                updateEducation(idx, {
                                  startDate: e.target.value,
                                })
                              }
                            />
                          </div>
                          <div className="profile-field">
                            <label
                              htmlFor={`edu-end-${idx}`}
                              className="profile-label"
                            >
                              {t("profile.eduEndLabel")}
                            </label>
                            <input
                              id={`edu-end-${idx}`}
                              type="text"
                              className="profile-input"
                              maxLength={PROFILE_LIMITS.dateLabelMax}
                              value={edu.endDate ?? ""}
                              onChange={(e) =>
                                updateEducation(idx, {
                                  endDate: e.target.value || null,
                                })
                              }
                            />
                          </div>
                        </div>
                        <div className="profile-subcard-actions">
                          <button
                            type="button"
                            className="portal-btn portal-btn--secondary"
                            onClick={() => removeEducation(idx)}
                          >
                            <Trash2 size={15} aria-hidden="true" />
                            <span>{t("profile.removeEducationButton")}</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Projects & Certifications */}
              <section className="profile-card">
                <div className="profile-card-header-row">
                  <h2 className="profile-card-title">
                    {t("profile.projectsSectionTitle")}
                  </h2>
                  <button
                    type="button"
                    className="portal-btn portal-btn--secondary"
                    onClick={handleAddProject}
                  >
                    <Plus size={16} aria-hidden="true" />
                    <span>{t("profile.addProjectButton")}</span>
                  </button>
                </div>

                {profile.projects.length === 0 ? (
                  <p className="profile-empty-hint">
                    {t("profile.emptyListHint")}
                  </p>
                ) : (
                  <div className="profile-item-stack">
                    {profile.projects.map((proj, idx) => (
                      <div key={idx} className="profile-subcard">
                        <div className="profile-grid-2">
                          <div className="profile-field">
                            <label
                              htmlFor={`proj-name-${idx}`}
                              className="profile-label"
                            >
                              {t("profile.projNameLabel")}
                            </label>
                            <input
                              id={`proj-name-${idx}`}
                              type="text"
                              className="profile-input"
                              maxLength={PROFILE_LIMITS.projectNameMax}
                              value={proj.name}
                              onChange={(e) =>
                                updateProject(idx, { name: e.target.value })
                              }
                            />
                          </div>
                          <div className="profile-field">
                            <label
                              htmlFor={`proj-url-${idx}`}
                              className="profile-label"
                            >
                              {t("profile.projUrlLabel")}
                            </label>
                            <input
                              id={`proj-url-${idx}`}
                              type="url"
                              className="profile-input"
                              maxLength={PROFILE_LIMITS.urlMax}
                              value={proj.url ?? ""}
                              onChange={(e) =>
                                updateProject(idx, {
                                  url: e.target.value || undefined,
                                })
                              }
                              placeholder="https://..."
                            />
                          </div>
                        </div>
                        <div className="profile-field">
                          <label
                            htmlFor={`proj-desc-${idx}`}
                            className="profile-label"
                          >
                            {t("profile.projDescriptionLabel")}
                          </label>
                          <textarea
                            id={`proj-desc-${idx}`}
                            className="profile-textarea"
                            rows={2}
                            maxLength={PROFILE_LIMITS.projectDescriptionMax}
                            value={proj.description}
                            onChange={(e) =>
                              updateProject(idx, {
                                description: e.target.value,
                              })
                            }
                          />
                        </div>
                        <div className="profile-field">
                          <label
                            htmlFor={`proj-highlights-${idx}`}
                            className="profile-label"
                          >
                            {t("profile.projHighlightsLabel")}
                          </label>
                          <textarea
                            id={`proj-highlights-${idx}`}
                            className="profile-textarea"
                            rows={2}
                            value={arrayToLines(proj.highlights)}
                            onChange={(e) =>
                              updateProject(idx, {
                                highlights: linesToArray(e.target.value).slice(
                                  0,
                                  PROFILE_LIMITS.projectHighlightsMaxItems
                                ),
                              })
                            }
                          />
                        </div>
                        <div className="profile-subcard-actions">
                          <button
                            type="button"
                            className="portal-btn portal-btn--secondary"
                            onClick={() => removeProject(idx)}
                          >
                            <Trash2 size={15} aria-hidden="true" />
                            <span>{t("profile.removeProjectButton")}</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="profile-card">
                <div className="profile-card-header-row">
                  <h2 className="profile-card-title">
                    {t("profile.certificationsSectionTitle")}
                  </h2>
                  <button
                    type="button"
                    className="portal-btn portal-btn--secondary"
                    onClick={handleAddCertification}
                  >
                    <Plus size={16} aria-hidden="true" />
                    <span>{t("profile.addCertificationButton")}</span>
                  </button>
                </div>

                {profile.certifications.length === 0 ? (
                  <p className="profile-empty-hint">
                    {t("profile.emptyListHint")}
                  </p>
                ) : (
                  <div className="profile-item-stack">
                    {profile.certifications.map((cert, idx) => (
                      <div key={idx} className="profile-subcard">
                        <div className="profile-grid-3">
                          <div className="profile-field">
                            <label
                              htmlFor={`cert-name-${idx}`}
                              className="profile-label"
                            >
                              {t("profile.certNameLabel")}
                            </label>
                            <input
                              id={`cert-name-${idx}`}
                              type="text"
                              className="profile-input"
                              maxLength={PROFILE_LIMITS.certificationNameMax}
                              value={cert.name}
                              onChange={(e) =>
                                updateCertification(idx, {
                                  name: e.target.value,
                                })
                              }
                            />
                          </div>
                          <div className="profile-field">
                            <label
                              htmlFor={`cert-issuer-${idx}`}
                              className="profile-label"
                            >
                              {t("profile.certIssuerLabel")}
                            </label>
                            <input
                              id={`cert-issuer-${idx}`}
                              type="text"
                              className="profile-input"
                              maxLength={PROFILE_LIMITS.certificationIssuerMax}
                              value={cert.issuer}
                              onChange={(e) =>
                                updateCertification(idx, {
                                  issuer: e.target.value,
                                })
                              }
                            />
                          </div>
                          <div className="profile-field">
                            <label
                              htmlFor={`cert-year-${idx}`}
                              className="profile-label"
                            >
                              {t("profile.certYearLabel")}
                            </label>
                            <input
                              id={`cert-year-${idx}`}
                              type="text"
                              className="profile-input"
                              maxLength={PROFILE_LIMITS.certificationYearMax}
                              value={cert.year}
                              onChange={(e) =>
                                updateCertification(idx, {
                                  year: e.target.value,
                                })
                              }
                            />
                          </div>
                        </div>
                        <div className="profile-subcard-actions">
                          <button
                            type="button"
                            className="portal-btn portal-btn--secondary"
                            onClick={() => removeCertification(idx)}
                          >
                            <Trash2 size={15} aria-hidden="true" />
                            <span>{t("profile.removeCertificationButton")}</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Save Bar */}
              <div className="profile-save-bar">
                <button
                  type="submit"
                  className="portal-btn portal-btn--primary"
                  disabled={saving}
                  data-testid="profile-save-button"
                >
                  <Save size={16} aria-hidden="true" />
                  <span>
                    {saving
                      ? t("profile.savingButton")
                      : t("profile.saveButton")}
                  </span>
                </button>
                {saveStatus && (
                  <p
                    className={
                      saveStatus.kind === "error"
                        ? "profile-feedback profile-feedback--error"
                        : "profile-feedback profile-feedback--success"
                    }
                    role="status"
                    data-testid="profile-save-status"
                  >
                    {saveStatus.message}
                  </p>
                )}
              </div>
            </form>

            {aiFeaturesEnabled && (
              <AiCredentialsSection
                onUnauthorized={() => setUnauthorized(true)}
              />
            )}

            <section
              className="profile-card"
              aria-labelledby="profile-my-data-title"
              data-testid="profile-my-data-section"
            >
              <div className="profile-card-header">
                <h2 id="profile-my-data-title" className="profile-card-title">
                  {t("profile.dataSectionTitle")}
                </h2>
                <p className="profile-card-desc">
                  {t("profile.dataSectionDescription")}
                </p>
              </div>

              <div className="profile-data-actions">
                <button
                  type="button"
                  className="portal-btn portal-btn--secondary"
                  disabled={exportingData}
                  data-testid="profile-export-data-button"
                  onClick={async () => {
                    setExportingData(true);
                    setDataStatus(null);
                    const res = await profileApiClient.exportData();
                    setExportingData(false);
                    if (!res.ok) {
                      if (res.status === 401) {
                        setUnauthorized(true);
                      } else {
                        setDataStatus({
                          kind: "error",
                          message: res.message || t("profile.exportDataError"),
                        });
                      }
                      return;
                    }

                    const blob = new Blob(
                      [JSON.stringify(res.data, null, 2)],
                      { type: "application/json;charset=utf-8" }
                    );
                    const url = URL.createObjectURL(blob);
                    const anchor = document.createElement("a");
                    anchor.href = url;
                    anchor.download = "radardev-meus-dados.json";
                    document.body.appendChild(anchor);
                    anchor.click();
                    anchor.remove();
                    URL.revokeObjectURL(url);

                    setDataStatus({
                      kind: "success",
                      message: t("profile.exportDataSuccess"),
                    });
                  }}
                >
                  <Download size={16} aria-hidden="true" />
                  <span>
                    {exportingData
                      ? t("profile.exportingDataButton")
                      : t("profile.exportDataButton")}
                  </span>
                </button>

                <button
                  type="button"
                  className="portal-btn portal-btn--danger-outline"
                  data-testid="profile-open-delete-dialog-button"
                  onClick={() => {
                    setDeleteConfirmText("");
                    setDeleteDialogError(null);
                    setDataStatus(null);
                    setDeleteDialogOpen(true);
                  }}
                >
                  <Trash2 size={16} aria-hidden="true" />
                  <span>{t("profile.deleteDataButton")}</span>
                </button>
              </div>

              {dataStatus && (
                <p
                  className={
                    dataStatus.kind === "error"
                      ? "profile-feedback profile-feedback--error"
                      : "profile-feedback profile-feedback--success"
                  }
                  role="status"
                  data-testid="profile-data-status"
                >
                  {dataStatus.message}
                </p>
              )}
            </section>

            <dialog
              ref={deleteDialogRef}
              className="portal-dialog profile-delete-dialog"
              aria-labelledby="profile-delete-dialog-title"
              data-testid="profile-delete-data-dialog"
              onClose={() => {
                setDeleteDialogOpen(false);
                setDeleteConfirmText("");
                setDeleteDialogError(null);
              }}
            >
              <h3
                id="profile-delete-dialog-title"
                className="profile-card-title"
              >
                {t("profile.deleteDialogTitle")}
              </h3>
              <p className="profile-card-desc">
                {t("profile.deleteDialogDescription")}
              </p>

              <div className="profile-field">
                <label
                  htmlFor="profile-delete-confirm-input"
                  className="profile-label"
                >
                  {t("profile.deleteDialogInputLabel")}
                </label>
                <input
                  id="profile-delete-confirm-input"
                  type="text"
                  className="profile-input"
                  autoComplete="off"
                  placeholder={t("profile.deleteDialogInputPlaceholder")}
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  data-testid="profile-delete-confirm-input"
                />
              </div>

              {deleteDialogError && (
                <p
                  className="profile-feedback profile-feedback--error"
                  role="alert"
                  data-testid="profile-delete-dialog-error"
                >
                  {deleteDialogError}
                </p>
              )}

              <div className="profile-delete-dialog-actions">
                <button
                  type="button"
                  className="portal-btn portal-btn--secondary"
                  disabled={deletingData}
                  data-testid="profile-delete-cancel-button"
                  onClick={() => setDeleteDialogOpen(false)}
                >
                  {t("profile.deleteDialogCancelButton")}
                </button>
                <button
                  type="button"
                  className="portal-btn portal-btn--danger"
                  disabled={
                    deletingData ||
                    deleteConfirmText.trim() !== DELETE_DATA_CONFIRMATION_WORD
                  }
                  data-testid="profile-delete-confirm-button"
                  onClick={async () => {
                    setDeletingData(true);
                    setDeleteDialogError(null);
                    const res = await profileApiClient.deleteData(
                      DELETE_DATA_CONFIRMATION_WORD
                    );
                    setDeletingData(false);
                    if (!res.ok) {
                      if (res.status === 401) {
                        setDeleteDialogOpen(false);
                        setUnauthorized(true);
                      } else {
                        setDeleteDialogError(
                          res.message || t("profile.deleteDataError")
                        );
                      }
                      return;
                    }

                    setProfile(EMPTY_PROFILE);
                    setSaveStatus(null);
                    setDeleteDialogOpen(false);
                    setDeleteConfirmText("");
                    setDataStatus({
                      kind: "success",
                      message: t("profile.deleteDataSuccess"),
                    });
                  }}
                >
                  {deletingData
                    ? t("profile.deleteDialogDeletingButton")
                    : t("profile.deleteDialogConfirmButton")}
                </button>
              </div>
            </dialog>
          </div>
        )}
      </div>
    </main>
  );
}

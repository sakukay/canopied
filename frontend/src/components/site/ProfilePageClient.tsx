"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import {
  ProfileOrganisationCard,
  ProfileSignedOutCard,
} from "@/components/profile/ProfileOrganisationCard";
import { SiteShell } from "@/components/site/SiteShell";
import {
  fetchWorkspaceProfile,
  type WorkspaceProfile,
  type WorkspaceProfileSummary,
} from "@/lib/api";
import {
  getCurrentIdToken,
  signOutUser,
  subscribeAuthState,
  type AuthSessionUser,
} from "@/lib/firebaseAuth";

export function ProfilePageClient() {
  const { messages } = useLanguage();
  const pm = messages.profile;

  const [authUser, setAuthUser] = useState<AuthSessionUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [idToken, setIdToken] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceProfile | null>(null);
  const [summary, setSummary] = useState<WorkspaceProfileSummary | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);

  useEffect(() => {
    const unsub = subscribeAuthState((user) => {
      setAuthUser(user);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authUser) {
      setIdToken(null);
      setWorkspace(null);
      setSummary(null);
      return;
    }

    let cancelled = false;
    setLoadingProfile(true);
    void (async () => {
      try {
        const token = await getCurrentIdToken();
        if (!token || cancelled) return;
        setIdToken(token);
        const profile = await fetchWorkspaceProfile(token);
        if (cancelled) return;
        setWorkspace(profile.workspace);
        setSummary(profile.summary);
      } catch {
        // Keep page calm if API is unreachable during local preview.
      } finally {
        if (!cancelled) setLoadingProfile(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authUser]);

  return (
    <SiteShell page="profile" mainClassName="wrap band tight">
      <div className="mx-auto grid max-w-[780px] gap-6">
        <header className="grid gap-2">
          <h1 className="h-l">{pm.title}</h1>
          <p className="lead m-0">{pm.subtitle}</p>
        </header>

        {!authReady || loadingProfile ? (
          <div className="panel grid gap-4 p-6 sm:p-8">
            <div className="sk h-14 w-full rounded-[16px]" />
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="sk h-24 rounded-[16px]" />
              <div className="sk h-24 rounded-[16px]" />
              <div className="sk h-24 rounded-[16px]" />
            </div>
            <div className="sk h-20 w-full rounded-[16px]" />
          </div>
        ) : authUser ? (
          <section className="panel p-6 sm:p-8" aria-label={pm.title}>
            <ProfileOrganisationCard
              idToken={idToken}
              email={authUser.email}
              displayName={authUser.displayName}
              workspace={workspace}
              summary={summary}
              onProfileUpdated={(nextWorkspace, nextSummary) => {
                setWorkspace(nextWorkspace);
                setSummary(nextSummary);
              }}
              onSignOut={() => signOutUser()}
            />
          </section>
        ) : (
          <ProfileSignedOutCard />
        )}
      </div>
    </SiteShell>
  );
}

export default ProfilePageClient;

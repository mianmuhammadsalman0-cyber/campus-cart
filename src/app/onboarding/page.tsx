import { SiteHeader } from "@/components/site-header";
import { OnboardingFlow } from "@/components/onboarding-flow";

export default function OnboardingPage() {
  return (
    <>
      <SiteHeader />
      <main className="onboarding-page">
        <OnboardingFlow />
      </main>
    </>
  );
}

import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
// NORI: Vercel Web Analytics. The `/react` entry, NOT `/next` — this is a Vite
// SPA, and the next entry assumes Next's router. The react entry tracks SPA
// route changes itself via the History API. No-ops outside Vercel (local dev
// and the desktop/Tauri build send nothing).
import { Analytics } from "@vercel/analytics/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { ThemeToggle } from "@/nori/components/ThemeToggle";
import { UrdfProvider } from "@/contexts/UrdfContext";
import { DragAndDropProvider } from "@/contexts/DragAndDropContext";
import { Toaster } from "@/components/ui/toaster";
import Landing from "@/pages/Landing";
import Teleoperation from "@/pages/Teleoperation";
import Calibration from "@/pages/Calibration";
import Recording from "@/pages/Recording";
import Training from "@/pages/Training";
import Inference from "@/pages/Inference";
import EditDataset from "@/pages/EditDataset";
import Upload from "@/pages/Upload";

import NotFound from "@/pages/NotFound";
import TeleopStopNotice from "@/components/TeleopStopNotice";
import UpdateNotice from "@/components/UpdateNotice";
// NORI: additive Nori laptop-app surface (all under /nori/*; no upstream routes touched).
import { NoriProvider } from "@/nori/NoriContext";
import { TeleopSessionProvider } from "@/nori/TeleopSessionContext";
import { AgentTaskProvider } from "@/nori/aspire/AgentTaskContext";
import NoriLayout from "@/nori/components/NoriLayout";
import SignIn from "@/nori/pages/sign-in";
import ForgotPassword from "@/nori/pages/forgot-password";
import ResetPassword from "@/nori/pages/reset-password";
import AuthCallback from "@/nori/pages/auth-callback";
import Account from "@/nori/pages/account";
import NoriHome from "@/nori/pages/home";
import MyStuff from "@/nori/pages/my-stuff";
import Pairing from "@/nori/pages/pairing";
import Marketplace from "@/nori/pages/marketplace";
import MarketplaceDetail from "@/nori/pages/marketplace-detail";
import TrainingHistory from "@/nori/pages/training-history";
import Remote from "@/nori/pages/remote";
import NoriMap from "@/nori/pages/map";
import MobileDrive from "@/nori/pages/mobile";
import VrLanding from "@/nori/pages/vr";
import DrivePage from "@/nori/pages/drive";
import ModelPage from "@/nori/pages/model";
import SimTaskPage from "@/nori/pages/simTask";
import LeaderSetup from "@/nori/pages/leader-setup";
import NoriCoding from "@/nori/pages/coding";
import NoriAgent from "@/nori/pages/agent";
import NoriTraining from "@/nori/pages/training";
import { TooltipProvider } from "@radix-ui/react-tooltip";
import { ApiProvider } from "./contexts/ApiContext";
import { HfAuthProvider } from "./contexts/HfAuthContext";

const queryClient = new QueryClient();

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ThemeProvider defaultTheme="light" storageKey="nori-ui-theme">
          <ApiProvider>
            <HfAuthProvider>
              <UrdfProvider>
                {/* NORI: DragAndDropProvider is NOT global. It listens on `document`,
                    so mounting it app-wide made dragging any file over any page —
                    the Nori home page included — raise a full-screen "Drop Urdf
                    Files Here" overlay. It is now scoped to the one route that
                    renders the viewer. To reuse it elsewhere, wrap that route the
                    same way rather than hoisting it back up here. */}
                <BrowserRouter>
                    <TeleopStopNotice />
                      <UpdateNotice />
                      <ThemeToggle />
                      <Routes>
                        {/* NORI: start on the Nori app; the upstream LeLab landing lives at /lelab. */}
                        <Route path="/" element={<Navigate to="/nori" replace />} />
                        <Route path="/lelab" element={<Landing />} />
                        {/* The only route that renders UrdfViewer (via VisualizerPanel),
                            and therefore the only one where drag-and-drop applies. */}
                        <Route
                          path="/teleoperation"
                          element={
                            <DragAndDropProvider>
                              <Teleoperation />
                            </DragAndDropProvider>
                          }
                        />
                        <Route path="/recording" element={<Recording />} />
                        <Route path="/upload" element={<Upload />} />
                        <Route path="/training" element={<Training />} />
                        <Route path="/training/:jobId" element={<Training />} />
                        <Route path="/inference" element={<Inference />} />
                        <Route path="/calibration" element={<Calibration />} />
                        <Route path="/edit-dataset" element={<EditDataset />} />

                        {/* NORI: Nori app routes, isolated under a NoriProvider + layout. */}
                        <Route path="/nori/sign-in" element={<NoriProvider><SignIn /></NoriProvider>} />
                        {/* Standalone (no auth gate): password reset request + recovery landing + email-confirm landing. */}
                        <Route path="/nori/forgot-password" element={<NoriProvider><ForgotPassword /></NoriProvider>} />
                        <Route path="/nori/reset-password" element={<NoriProvider><ResetPassword /></NoriProvider>} />
                        <Route path="/nori/auth/callback" element={<NoriProvider><AuthCallback /></NoriProvider>} />
                        {/* Standalone headset entry — providers but NO NoriLayout nav, and no
                            auth gate (VR needs only public config + room + token). This is the
                            LeLab-free hosted VR surface; see DEPLOY_FRONTEND.md. */}
                        <Route
                          path="/nori/vr"
                          element={
                            <NoriProvider>
                              <TeleopSessionProvider>
                                <VrLanding />
                              </TeleopSessionProvider>
                            </NoriProvider>
                          }
                        />
                        {/* Hosted 2D "drive it now" quick-start — same providers, no NoriLayout
                            nav, no auth gate (LAN driving needs only public config + room + token;
                            an optional sign-in unlocks cross-network relay). See DEPLOY_FRONTEND.md. */}
                        <Route
                          path="/nori/drive"
                          element={
                            <NoriProvider>
                              <TeleopSessionProvider>
                                <DrivePage />
                              </TeleopSessionProvider>
                            </NoriProvider>
                          }
                        />
                        {/* Public model viewer: no NoriLayout nav, no auth gate,
                            and no robot needed — the model is a static asset. The
                            link we hand a developer evaluating the A3. */}
                        <Route path="/nori/model" element={<ModelPage />} />
                        <Route path="/nori/sim-task" element={<SimTaskPage />} />
                        <Route
                          path="/nori"
                          element={
                            <NoriProvider>
                              <TeleopSessionProvider>
                                <AgentTaskProvider>
                                  <NoriLayout />
                                </AgentTaskProvider>
                              </TeleopSessionProvider>
                            </NoriProvider>
                          }
                        >
                          <Route index element={<NoriHome />} />
                          <Route path="account" element={<Account />} />
                          <Route path="coding" element={<NoriCoding />} />
                          <Route path="agent" element={<NoriAgent />} />
                          <Route path="training" element={<NoriTraining />} />
                          <Route path="training/:jobId" element={<NoriTraining />} />
                          <Route path="remote" element={<Remote />} />
                          <Route path="map" element={<NoriMap />} />
                          <Route path="mobile" element={<MobileDrive />} />
                          <Route path="leader-setup" element={<LeaderSetup />} />
                          <Route path="pairing" element={<Pairing />} />
                          <Route path="my-stuff" element={<MyStuff />} />
                          <Route path="marketplace" element={<Marketplace />} />
                          <Route path="marketplace/:ref" element={<MarketplaceDetail />} />
                          <Route path="training-history" element={<TrainingHistory />} />
                        </Route>

                        <Route path="*" element={<NotFound />} />
                      </Routes>
                    <Toaster />
                    <Analytics />
                </BrowserRouter>
              </UrdfProvider>
            </HfAuthProvider>
          </ApiProvider>
        </ThemeProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;

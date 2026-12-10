import { lazy, Suspense } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Loading } from "./components/Status";
import { ConnectionBanner } from "./components/ConnectionBanner";
import { UpdateBanner } from "./components/UpdateBanner";
import { Home } from "./screens/Home";
import { JoinByCode } from "./screens/JoinByCode";
import { NotFound } from "./screens/NotFound";
// Только метка редакции из index.html — лёгкий модуль без слоя данных (главная и /j не тянут Firebase).
import { edition } from "./data/edition";

const agency = edition() !== "lite";

// Экраны грузятся по отдельности: телефону гостя не нужен код пульта и студии.
const Studio = lazy(() => import("./screens/studio/Studio").then((m) => ({ default: m.Studio })));
const NewGame = lazy(() => import("./screens/studio/NewGame").then((m) => ({ default: m.NewGame })));
const GameEditor = lazy(() => import("./screens/studio/GameEditor").then((m) => ({ default: m.GameEditor })));
const Rehearsal = lazy(() => import("./screens/studio/Rehearsal").then((m) => ({ default: m.Rehearsal })));
const Launch = lazy(() => import("./screens/studio/Launch").then((m) => ({ default: m.Launch })));
const ChangePassword = lazy(() =>
  import("./screens/studio/ChangePassword").then((m) => ({ default: m.ChangePassword })),
);
const Team = lazy(() => import("./screens/studio/Team").then((m) => ({ default: m.Team })));
const Activity = lazy(() => import("./screens/studio/Activity").then((m) => ({ default: m.Activity })));
const Calendar = lazy(() => import("./screens/studio/Calendar").then((m) => ({ default: m.Calendar })));
const Finance = lazy(() => import("./screens/studio/Finance").then((m) => ({ default: m.Finance })));
const ReviewPage = lazy(() => import("./screens/ReviewPage").then((m) => ({ default: m.ReviewPage })));
const PollPage = lazy(() => import("./screens/PollPage").then((m) => ({ default: m.PollPage })));
const Photos = lazy(() => import("./screens/studio/Photos").then((m) => ({ default: m.Photos })));
const Decks = lazy(() => import("./screens/studio/Decks").then((m) => ({ default: m.Decks })));
const Reviews = lazy(() => import("./screens/studio/Reviews").then((m) => ({ default: m.Reviews })));
const Clients = lazy(() => import("./screens/studio/Clients").then((m) => ({ default: m.Clients })));
const PrivacySearch = lazy(() => import("./screens/studio/PrivacySearch").then((m) => ({ default: m.PrivacySearch })));
const EditorGuide = lazy(() => import("./screens/studio/EditorGuide").then((m) => ({ default: m.EditorGuidePage })));
const Guide = lazy(() => import("./screens/studio/Guide").then((m) => ({ default: m.Guide })));
const SalesGuide = lazy(() => import("./screens/studio/SalesGuide").then((m) => ({ default: m.SalesGuide })));
const Abilities = lazy(() => import("./screens/studio/Abilities").then((m) => ({ default: m.Abilities })));
const HostGames = lazy(() => import("./screens/studio/HostGames").then((m) => ({ default: m.HostGames })));
const Profile = lazy(() => import("./screens/studio/Profile").then((m) => ({ default: m.Profile })));
const Results = lazy(() => import("./screens/Results").then((m) => ({ default: m.Results })));
const HostConsole = lazy(() => import("./screens/HostConsole").then((m) => ({ default: m.HostConsole })));
const HallScreen = lazy(() => import("./screens/HallScreen").then((m) => ({ default: m.HallScreen })));
const Brand = lazy(() => import("./screens/Brand").then((m) => ({ default: m.Brand })));
const VenueForm = lazy(() => import("./screens/venues/VenueForm").then((m) => ({ default: m.VenueForm })));
const RequestForm = lazy(() => import("./screens/venues/RequestForm").then((m) => ({ default: m.RequestForm })));
const OfferPage = lazy(() => import("./screens/venues/OfferPage").then((m) => ({ default: m.OfferPage })));
const VenuesHome = lazy(() => import("./screens/venues/VenuesHome").then((m) => ({ default: m.VenuesHome })));
const VenueDetail = lazy(() => import("./screens/venues/VenueDetail").then((m) => ({ default: m.VenueDetail })));
const NewVenue = lazy(() => import("./screens/venues/VenueDetail").then((m) => ({ default: m.NewVenue })));
const RequestDetail = lazy(() => import("./screens/venues/RequestDetail").then((m) => ({ default: m.RequestDetail })));
const VenueQrPage = lazy(() => import("./screens/venues/VenueQrPage").then((m) => ({ default: m.VenueQrPage })));
const Play = lazy(() => import("./screens/Play").then((m) => ({ default: m.Play })));
const AudienceVote = lazy(() => import("./screens/AudienceVote").then((m) => ({ default: m.AudienceVote })));

export function App() {
  return (
    <BrowserRouter>
      <ConnectionBanner />
      <UpdateBanner />
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/studio" element={<Studio />} />
          <Route path="/studio/new" element={<NewGame />} />
          <Route path="/studio/games/:gameId" element={<GameEditor />} />
          <Route path="/studio/launch/:gameId" element={<Launch />} />
          <Route path="/studio/rehearsal/:gameId" element={<Rehearsal />} />
          <Route path="/studio/password" element={<ChangePassword />} />
          <Route path="/studio/decks" element={<Decks />} />
          <Route path="/studio/guide" element={<Guide />} />
          <Route path="/studio/editor-guide" element={<EditorGuide />} />
          <Route path="/studio/host-games" element={<HostGames />} />
          <Route path="/admin" element={<Team manage />} />
          <Route path="/host/:code" element={<HostConsole />} />
          <Route path="/screen/:code" element={<HallScreen />} />
          <Route path="/play/:code" element={<Play />} />
          <Route path="/vote/:code" element={<AudienceVote />} />
          <Route path="/poll/:pollId" element={<PollPage />} />
          <Route path="/j" element={<JoinByCode />} />
          <Route path="/s" element={<JoinByCode target="screen" />} />
          <Route path="/results/:resultId" element={<Results />} />
          <Route path="/brand" element={<Brand />} />
          {/* Разделы агентства (команда, клиенты, площадки, отзывы, фотоотчёты) — только у агентства; в Лайте — «не найдено». */}
          {agency && (
            <>
              <Route path="/studio/team" element={<Team />} />
              <Route path="/studio/activity" element={<Activity />} />
              <Route path="/studio/calendar" element={<Calendar />} />
              <Route path="/studio/finance" element={<Finance />} />
              <Route path="/studio/clients" element={<Clients />} />
              <Route path="/studio/reviews" element={<Reviews />} />
              <Route path="/studio/photos" element={<Photos />} />
              <Route path="/studio/privacy" element={<PrivacySearch />} />
              <Route path="/studio/sales-guide" element={<SalesGuide />} />
              <Route path="/studio/abilities" element={<Abilities />} />
              <Route path="/studio/profile" element={<Profile />} />
              <Route path="/studio/qr" element={<VenueQrPage />} />
              <Route path="/venues" element={<VenuesHome />} />
              <Route path="/venues/new" element={<NewVenue />} />
              <Route path="/venues/v/:venueId" element={<VenueDetail />} />
              <Route path="/venues/r/:requestId" element={<RequestDetail />} />
              <Route path="/v" element={<VenueForm />} />
              <Route path="/r" element={<RequestForm />} />
              <Route path="/o/:offerId" element={<OfferPage />} />
              <Route path="/review/:sessionId" element={<ReviewPage />} />
            </>
          )}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

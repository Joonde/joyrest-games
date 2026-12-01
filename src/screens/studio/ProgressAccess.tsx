import { useEffect } from "react";
import { HostGate } from "../../components/HostGate";
import { StudioSkeleton } from "../../components/Skeleton";
import { Loading } from "../../components/Status";

export function ProgressAccess() {
  return (
    <HostGate requireAdmin skeleton={<StudioSkeleton />}>
      {() => <OpenProgress />}
    </HostGate>
  );
}

function OpenProgress() {
  useEffect(() => {
    window.location.replace("/studio/progress");
  }, []);
  return <Loading />;
}

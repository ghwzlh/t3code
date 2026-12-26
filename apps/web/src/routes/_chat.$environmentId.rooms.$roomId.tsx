import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { RoomId } from "@t3tools/contracts/rooms";
import { createFileRoute } from "@tanstack/react-router";

import { RoomView } from "../components/rooms/RoomView";

function RoomRoute() {
  const { environmentId, roomId } = Route.useParams();
  return (
    <RoomView
      key={`${environmentId}:${roomId}`}
      environmentId={EnvironmentId.make(environmentId)}
      roomId={RoomId.make(roomId)}
    />
  );
}

export const Route = createFileRoute("/_chat/$environmentId/rooms/$roomId")({
  component: RoomRoute,
});

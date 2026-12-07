import { assertEquals } from "jsr:@std/assert";
import { GROUP_TURN_RESPONSE_FORMAT, STORY_TURN_RESPONSE_FORMAT } from "./roleplay-output-schemas.ts";

function assertStrictObject(schema: Record<string, any>) {
  assertEquals(schema.type, "object");
  assertEquals(schema.additionalProperties, false);
  assertEquals(
    [...schema.required].sort(),
    Object.keys(schema.properties).sort(),
  );
}

Deno.test("single Story schema requires every side-effect field in one response", () => {
  const schema = STORY_TURN_RESPONSE_FORMAT.json_schema.schema;
  assertStrictObject(schema);
  assertEquals(schema.required, [
    "reply",
    "relationship_event",
    "relationship_initialization",
    "affinity_delta",
    "affinity_reason",
    "phone_events",
    "suggested_replies",
    "story_world_state",
  ]);
  assertStrictObject(schema.properties.phone_events.items);
  assertEquals(schema.properties.phone_events.items.required, [
    "event_type", "title", "body", "field_index", "field_id",
  ]);
});

Deno.test("group schema requires speeches, every member phone state, world state, and suggestions", () => {
  const schema = GROUP_TURN_RESPONSE_FORMAT.json_schema.schema;
  assertStrictObject(schema);
  assertEquals(schema.required, [
    "speeches", "phone_updates", "story_world_state", "suggested_replies",
  ]);
  assertStrictObject(schema.properties.speeches.items);
  assertStrictObject(schema.properties.phone_updates.items);
  assertStrictObject(schema.properties.phone_updates.items.properties.notifications.items);
});

// One message to many people. Staff only, checked in lib/messages. With
// `preview`, says who it would reach and sends nothing.
import { handle } from "@/lib/messages/http";
import { announce, previewAnnouncement } from "@/lib/messages";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const POST = handle((me, input) => (input.preview ? previewAnnouncement(me, input) : announce(me, input)));

import { SlackAdapter, type SlackAdapterConfig } from "@chat-adapter/slack";

/** A socket belongs to the app, whereas this agent has one workspace's bot
 * token. An installation elsewhere must never dispatch into this agent. */
export class WorkspaceSlackSocketAdapter extends SlackAdapter {
  constructor(private readonly teamId: string, config: SlackAdapterConfig) {
    super({ ...config, mode: "socket" });
  }

  protected override async routeSocketEvent(...args: Parameters<SlackAdapter["routeSocketEvent"]>): Promise<void> {
    const [body, , ack] = args;
    const team = (body.team as { id?: string } | undefined)?.id ?? body.team_id;
    const installations = Array.isArray(body.authorizations) ? body.authorizations : [];
    const matches = installations.length
      ? installations.some((installation) => installation?.team_id === this.teamId)
      : team === this.teamId;
    if (!matches) {
      await ack();
      return;
    }
    await super.routeSocketEvent(...args);
  }
}

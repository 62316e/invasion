import { definePlugin, renderRankingCard } from "../../sdk/index.ts";
import { createDonationStore } from "./store.ts";

export { createDonationStore } from "./store.ts";

export const donationsPlugin = definePlugin({
  name: "donations",
  setup(sdk) {
    const donations = createDonationStore(sdk.db);
    sdk.services.provide("donations", donations);

    sdk.hud.registerWidget({
      id: "podium_donators",
      pageId: "inv_podium_donators",
      title: "Top Donators",
      phases: ["podium"],
      managedByHudStore: false,
      fixedLayout: { posX: 112, posY: -6, width: 46, height: 44 },
      render({ runtime, login, placement, theme }) {
        const topDonors = donations.getTopDonators(runtime.id, 6);
        const donorProfiles = sdk.players.getByLogins(topDonors.map((d) => d.playerLogin));
        return renderRankingCard({
          title: "TOP DONATORS",
          icon: "coins",
          accentColor: sdk.theme.withAlpha(theme.hex.recordDedi, "dd"),
          highlightColor: sdk.theme.withAlpha(theme.hex.accent, "55"),
          emptyLabel: "Use /donate <planets>",
          rows: topDonors.map((d) => ({
            rank: d.rank,
            displayName: donorProfiles.get(d.playerLogin)?.nickname ?? d.playerLogin,
            formattedValue: `${d.totalAmount} P`,
            isCurrentPlayer: d.playerLogin === login,
          })),
          placement,
        });
      },
    });

    sdk.events.on("billUpdated", async ({ server, billId, state, stateName }) => {
      const snap = server.snapshot();
      const t = sdk.getTheme(server.id);
      if (state === 4) {
        const paid = donations.resolveBill(server.id, billId, "paid");
        if (paid) {
          const donor = sdk.formatPlayer(server.id, paid.playerLogin, t.chat.text);
          if (paid.destinationLogin === snap.serverLogin) {
            await server.sendChat(
              `${donor} donated ${t.chat.recordDedi}${paid.amount} Planets${t.chat.text} to the server! Thank you!`
            );
          } else {
            const target = sdk.formatPlayer(server.id, paid.destinationLogin, t.chat.text);
            await server.sendChatToLogin(
              paid.playerLogin,
              `${t.chat.success}Donated ${t.chat.recordDedi}${paid.amount} Planets${t.chat.success} to ${target}`
            );
          }
          await sdk.hud.renderServer(server);
        }
      } else if (state === 5) {
        const refused = donations.resolveBill(server.id, billId, "refused");
        if (refused) {
          await server.sendChatToLogin(refused.playerLogin, `${t.chat.muted}Donation cancelled — no planets billed.`);
        }
      } else if (state === 6) {
        const failed = donations.resolveBill(server.id, billId, "error");
        if (failed) {
          await server.sendChatToLogin(failed.playerLogin, `${t.chat.error}Donation error: ${stateName || "Unknown error"}`);
        }
      }
    });

    sdk.chat.register({
      name: "donate",
      summary: "Donate Planets to the server (/donate <amount> [login])",
      async execute(cmd) {
        const server = sdk.servers.get(cmd.serverId);
        if (!server) return;
        const t = sdk.getTheme(cmd.serverId);
        const amount = Number.parseInt(cmd.args[0] ?? "", 10);
        const target = cmd.args[1]?.trim();
        if (!Number.isFinite(amount) || amount < 10 || amount > 1000000) {
          await cmd.reply(`Usage: ${t.chat.accent}/donate <amount> [login] ${t.chat.muted}(min 10 Planets)`);
          return;
        }
        try {
          const snap = server.snapshot();
          const destination = target && target.length > 0 ? target : snap.serverLogin;
          const billId = await server.sendBill(cmd.login, amount, "Planets Donation", destination);
          if (billId <= 0) {
            await cmd.reply(`${t.chat.error}Could not create Planets bill on this server.`);
            return;
          }
          donations.createPendingBill({
            serverId: server.id,
            playerLogin: cmd.login,
            destinationLogin: destination,
            amount,
            billId,
          });
          await cmd.reply(
            `${t.chat.info}Donation bill #${billId} sent for ${t.chat.recordDedi}${amount} Planets${t.chat.info}. Confirm in-game to complete.`
          );
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          await cmd.reply(`${t.chat.error}Donation bill failed: ${reason}`);
        }
      },
    });

    sdk.chat.register({
      name: "donators",
      aliases: ["topdonors", "topdonators"],
      summary: "Show top server donators",
      async execute(cmd) {
        const t = sdk.getTheme(cmd.serverId);
        const top = donations.getTopDonators(cmd.serverId, 10);
        if (top.length === 0) {
          await cmd.reply(`${t.chat.muted}No donations recorded yet. Support the server with ${t.chat.accent}/donate <amount>`);
          return;
        }
        const profiles = sdk.players.getByLogins(top.map((d) => d.playerLogin));
        const summary = top
          .map((d) => {
            const nick = profiles.get(d.playerLogin)?.nickname ?? d.playerLogin;
            return `${t.chat.recordDedi}#${d.rank} ${t.chat.text}${nick}$z$s ${t.chat.muted}(${t.chat.text}${d.totalAmount} P${t.chat.muted})`;
          })
          .join(` ${t.chat.muted}| `);
        await cmd.reply(`${t.chat.recordDedi}Top Donators${t.chat.text}: ${summary}`);
      },
    });
  },
});

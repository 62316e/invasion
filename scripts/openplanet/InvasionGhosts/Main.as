[Setting category="General" name="Enabled"]
bool S_Enabled = true;

[Setting category="General" name="Invasion API Base URL (blank = auto-detect)"]
string S_ApiBaseUrl = "";

[Setting category="General" name="Auto-load best ghost on map change"]
bool S_AutoLoadBest = false;

[Setting category="General" name="Poll interval (ms)" min=1500 max=10000]
uint S_PollIntervalMs = 3000;

[Setting category="UI" name="Show control window"]
bool S_ShowOverlay = false;

string g_lastMapUid = "";
string g_lastHandledReqKey = "";
bool g_autoLoadedForMap = false;
string g_detectedApiUrl = "";
string g_activeLabel = "";
string g_activeUrl = "";
string g_statusText = "Idle";
string g_bestUrl = "";
string g_bestLabel = "";
string g_mxWrUrl = "";
string g_mxWrLabel = "";
string g_local1Url = "";
string g_local1Label = "";
bool g_busy = false;
bool g_forcePoll = false;
string g_pendingUrl = "";
string g_pendingLabel = "";
bool g_pendingClear = false;
uint g_downloadCounter = 0;

#if MP4
CGameCtnGhost@ g_activeGhost = null;
#endif

string TrimTrailingSlash(const string &in url) {
    string outUrl = url.Trim();
    while (outUrl.EndsWith("/")) {
        outUrl = outUrl.SubStr(0, outUrl.Length - 1);
    }
    return outUrl;
}

string GetStringField(Json::Value@ obj, const string &in key) {
    if (obj is null || obj.GetType() != Json::Type::Object) return "";
    if (!obj.HasKey(key)) return "";
    auto val = obj[key];
    if (val.GetType() != Json::Type::String) return "";
    return string(val);
}

int GetIntField(Json::Value@ obj, const string &in key, int fallback = -1) {
    if (obj is null || obj.GetType() != Json::Type::Object) return fallback;
    if (!obj.HasKey(key)) return fallback;
    auto val = obj[key];
    if (val.GetType() != Json::Type::Number) return fallback;
    return int(val);
}

#if MP4
string GetLocalLogin(CTrackMania@ app) {
    if (app is null || app.Network is null) return "";
    auto net = cast<CTrackManiaNetwork>(app.Network);
    if (net !is null && net.PlayerInfo !is null) {
        return string(net.PlayerInfo.Login);
    }
    if (app.Network.ClientManiaAppPlayground !is null && app.Network.ClientManiaAppPlayground.LocalUser !is null) {
        return string(app.Network.ClientManiaAppPlayground.LocalUser.Login);
    }
    return "";
}

string GetServerLogin(CTrackMania@ app) {
    if (app is null || app.Network is null || app.Network.ServerInfo is null) return "";
    auto srv = cast<CGameCtnNetServerInfo>(app.Network.ServerInfo);
    if (srv is null) return "";
    return string(srv.ServerLogin);
}

string GetCurrentMapUid(CTrackMania@ app) {
    if (app is null || app.RootMap is null || app.RootMap.MapInfo is null) return "";
    return string(app.RootMap.MapInfo.MapUid);
}

void ClearActiveGhost(CTrackMania@ app) {
    if (app !is null) {
        auto race = cast<CTrackManiaRace>(app.CurrentPlayground);
        if (race !is null) {
            string localLogin = GetLocalLogin(app);
            for (int i = int(race.RaceGhosts.Length) - 1; i >= 0; i--) {
                auto g = race.RaceGhosts[i];
                if (g is null) continue;
                string nick = string(g.GhostNickname);
                bool isTagged = nick.StartsWith("$0ff[GHOST]") || nick.StartsWith("\\$0ff[GHOST]");
                bool isForeign = localLogin.Length > 0 && string(g.GhostLogin) != localLogin;
                if (g is g_activeGhost || isTagged || isForeign) {
                    race.RaceGhosts.Remove(uint(i));
                }
            }
        }
    }
    @g_activeGhost = null;
    g_activeLabel = "";
    g_activeUrl = "";
    g_statusText = "Ghost cleared";
}

void OnDestroyed() {
    ClearActiveGhost(cast<CTrackMania>(GetApp()));
}

void OnDisabled() {
    ClearActiveGhost(cast<CTrackMania>(GetApp()));
}

string NormalizeDetectedUrl(const string &in rawVal) {
    string val = rawVal.Trim();
    if (val.StartsWith("inv_api:")) {
        val = val.SubStr(8).Trim();
    }
    val = TrimTrailingSlash(val);
    if (val.StartsWith("http://") || val.StartsWith("https://")) {
        return val;
    }
    return "";
}

string ExtractApiUrlFromPage(CGameManialinkPage@ page) {
    if (page is null) return "";
    auto ctrl = page.GetFirstChild("inv_api_url");
    if (ctrl is null) return "";
    auto lbl = cast<CGameManialinkLabel>(ctrl);
    if (lbl is null) return "";
    return NormalizeDetectedUrl(string(lbl.Value));
}

string FindApiUrlInControl(CControlBase@ node, uint depth = 0) {
    if (node is null || depth > 18) return "";
    auto lbl = cast<CControlLabel>(node);
    if (lbl !is null) {
        string text = string(lbl.Label);
        if (text.StartsWith("inv_api:")) {
            string u = NormalizeDetectedUrl(text);
            if (u.Length > 0) return u;
        }
        string id = string(node.IdName);
        if (id == "inv_api_url" || id.EndsWith("inv_api_url")) {
            string u = NormalizeDetectedUrl(text);
            if (u.Length > 0) return u;
        }
    }
    auto container = cast<CControlContainer>(node);
    if (container !is null) {
        auto childs = container.Childs;
        for (uint i = 0; i < childs.Length; i++) {
            string found = FindApiUrlInControl(childs[i], depth + 1);
            if (found.Length > 0) return found;
        }
    }
    return "";
}

string ResolveApiBaseUrl(CTrackMania@ app) {
    string manual = TrimTrailingSlash(S_ApiBaseUrl);
    if (manual.Length > 0) {
        return manual;
    }
    string found = "";
    if (app !is null) {
        if (app.CurrentPlayground !is null && app.CurrentPlayground.Interface !is null) {
            auto iface = app.CurrentPlayground.Interface;
            if (found.Length == 0 && iface.ManialinkPage !is null) {
                found = FindApiUrlInControl(iface.ManialinkPage);
            }
            if (found.Length == 0 && iface.InterfaceRoot !is null) {
                found = FindApiUrlInControl(iface.InterfaceRoot);
            }
            if (found.Length == 0 && iface.ManialinkScriptHandler !is null) {
                found = ExtractApiUrlFromPage(iface.ManialinkScriptHandler.Page);
            }
            if (found.Length == 0 && iface.ManialinkScriptHandlerBasic !is null) {
                found = ExtractApiUrlFromPage(iface.ManialinkScriptHandlerBasic.Page);
            }
        }
        if (found.Length == 0 && app.Network !is null && app.Network.ClientManiaAppPlayground !is null) {
            auto layers = app.Network.ClientManiaAppPlayground.UILayers;
            for (uint i = 0; i < layers.Length; i++) {
                auto layer = layers[i];
                if (layer is null) continue;
                found = ExtractApiUrlFromPage(layer.LocalPage);
                if (found.Length > 0) break;
            }
        }
    }
    if (found.Length > 0) {
        if (g_detectedApiUrl != found) {
            g_detectedApiUrl = found;
            print("[InvasionReplays] Auto-detected API: " + found);
        }
        return found;
    }
    return g_detectedApiUrl;
}

void ReportGhostStatus(CTrackMania@ app, const string &in reqKey, bool ok, const string &in label, const string &in message) {
    if (reqKey.Length == 0) return;
    string baseUrl = ResolveApiBaseUrl(app);
    if (baseUrl.Length == 0) return;
    string login = GetLocalLogin(app);
    if (login.Length == 0) return;
    string serverLogin = GetServerLogin(app);

    auto payload = Json::Object();
    payload["login"] = login;
    payload["server"] = serverLogin;
    payload["reqKey"] = reqKey;
    payload["ok"] = ok;
    payload["label"] = label;
    payload["message"] = message;

    auto req = Net::HttpPost(baseUrl + "/api/ghost/status", Json::Write(payload), "application/json");
    uint started = Time::Now;
    while (!req.Finished() && (Time::Now - started) < 5000) {
        yield();
    }
    if (!req.Finished()) {
        warn("[InvasionReplays] Status report timed out after 5s");
        return;
    }
    if (req.ResponseCode() != 200) {
        warn("[InvasionReplays] Status report failed (HTTP " + tostring(req.ResponseCode()) + "): " + req.String());
    }
}

void LoadGhostFromUrl(CTrackMania@ app, const string &in url, const string &in label, const string &in reqKey = "") {
    if (url.Length == 0) return;
    if (app is null || app.CurrentPlayground is null) {
        g_statusText = "Not in active playground";
        ReportGhostStatus(app, reqKey, false, label, g_statusText);
        return;
    }

    auto race = cast<CTrackManiaRace>(app.CurrentPlayground);
    if (race is null) {
        g_statusText = "CurrentPlayground is not CTrackManiaRace";
        warn("[InvasionReplays] CurrentPlayground is not CTrackManiaRace");
        ReportGhostStatus(app, reqKey, false, label, g_statusText);
        return;
    }

    g_busy = true;
    g_statusText = "Downloading " + label + "...";
    print("[InvasionReplays] Downloading ghost: " + label + " (" + url + ")");

    ClearActiveGhost(app);

    string relFolder = "Replays/InvasionReplays";
    string absFolder = IO::FromUserGameFolder(relFolder);
    if (!IO::FolderExists(absFolder)) {
        IO::CreateFolder(absFolder, true);
    } else {
        auto oldFiles = IO::IndexFolder(absFolder, false);
        for (uint i = 0; i < oldFiles.Length; i++) {
            if (oldFiles[i].EndsWith(".Replay.Gbx")) {
                IO::Delete(oldFiles[i]);
            }
        }
    }

    g_downloadCounter++;
    string fileName = "ghost_" + tostring(g_downloadCounter) + ".Replay.Gbx";
    string relPath = relFolder + "/" + fileName;
    string absPath = IO::FromUserGameFolder(relPath);

    auto req = Net::HttpGet(url);
    uint started = Time::Now;
    while (!req.Finished() && (Time::Now - started) < 15000) {
        yield();
    }

    if (!req.Finished()) {
        g_statusText = "HTTP download timed out after 15s";
        warn("[InvasionReplays] " + g_statusText);
        g_busy = false;
        ReportGhostStatus(app, reqKey, false, label, g_statusText);
        return;
    }

    if (req.ResponseCode() != 200) {
        g_statusText = "HTTP download failed (" + tostring(req.ResponseCode()) + "): " + req.Error();
        warn("[InvasionReplays] " + g_statusText);
        g_busy = false;
        ReportGhostStatus(app, reqKey, false, label, g_statusText);
        return;
    }

    req.SaveToFile(absPath);
    yield();

    auto userFolder = Fids::GetUserFolder(relFolder);
    if (userFolder !is null) {
        Fids::UpdateTree(userFolder, true);
    }

    auto fid = Fids::GetUser(relPath);
    if (fid is null) {
        g_statusText = "Fids::GetUser failed for " + relPath;
        warn("[InvasionReplays] " + g_statusText);
        g_busy = false;
        ReportGhostStatus(app, reqKey, false, label, g_statusText);
        return;
    }

    auto nod = Fids::Preload(fid);
    auto replay = cast<CGameCtnReplayRecord>(nod);
    CGameCtnGhost@ ghost = null;
    if (replay !is null && replay.Ghosts.Length > 0) {
        @ghost = replay.Ghosts[0];
    } else {
        @ghost = cast<CGameCtnGhost>(nod);
    }

    if (ghost is null) {
        g_statusText = "Replay contains no ghost";
        warn("[InvasionReplays] Preloaded nod had no CGameCtnGhost for " + relPath);
        g_busy = false;
        ReportGhostStatus(app, reqKey, false, label, g_statusText);
        return;
    }

    if (ghost.Duration == 0) {
        g_statusText = "Replay has no 3D ghost samples";
        warn("[InvasionReplays] Ghost has Duration=0 (validation-only replay) for " + relPath);
        g_busy = false;
        ReportGhostStatus(app, reqKey, false, label, g_statusText);
        return;
    }

    for (int i = int(race.RaceGhosts.Length) - 1; i >= 0; i--) {
        auto existing = race.RaceGhosts[i];
        if (existing !is null && existing.RaceTime == ghost.RaceTime && string(existing.GhostLogin) == string(ghost.GhostLogin)) {
            race.RaceGhosts.Remove(uint(i));
        }
    }

    uint beforeCount = race.RaceGhosts.Length;
    race.RaceGhosts.Add(ghost);
    race.IsBestRaceGhostVisible = true;
    @g_activeGhost = ghost;
    g_activeLabel = label;
    g_activeUrl = url;
    g_statusText = "Loaded: " + label + " (RaceGhosts: " + tostring(beforeCount) + " -> " + tostring(race.RaceGhosts.Length) + ")";
    print("[InvasionReplays] " + g_statusText + " | GhostTime=" + tostring(ghost.RaceTime) + "ms Duration=" + tostring(ghost.Duration) + "ms");
    g_busy = false;
    ReportGhostStatus(app, reqKey, true, label, g_statusText);
}

void PollInvasionApi(CTrackMania@ app, const string &in mapUid, const string &in login, const string &in serverLogin) {
    string baseUrl = ResolveApiBaseUrl(app);
    if (baseUrl.Length == 0) {
        g_statusText = "Waiting for Invasion server";
        return;
    }

    string endpoint = baseUrl + "/api/ghost?login=" + Net::UrlEncode(login);
    if (serverLogin.Length > 0) {
        endpoint += "&server=" + Net::UrlEncode(serverLogin);
    }

    auto req = Net::HttpGet(endpoint);
    uint started = Time::Now;
    while (!req.Finished() && (Time::Now - started) < 8000) {
        yield();
    }

    if (!req.Finished()) {
        g_statusText = "API timed out, retrying";
        return;
    }

    if (req.ResponseCode() != 200) {
        g_statusText = "API unreachable (HTTP " + tostring(req.ResponseCode()) + ")";
        return;
    }

    auto root = Json::Parse(req.String());
    if (root is null || root.GetType() != Json::Type::Object) return;

    string apiServerLogin = GetStringField(root, "serverLogin");
    if (apiServerLogin.Length > 0 && serverLogin.Length > 0 && apiServerLogin.ToLower() != serverLogin.ToLower()) {
        g_statusText = "Not connected to configured Invasion server";
        return;
    }

    string apiMapUid = GetStringField(root, "mapUid");
    if (apiMapUid.Length == 0 || apiMapUid != mapUid) {
        return;
    }

    g_bestUrl = "";
    g_bestLabel = "";
    g_mxWrUrl = "";
    g_mxWrLabel = "";
    g_local1Url = "";
    g_local1Label = "";

    if (root.HasKey("available") && root["available"].GetType() == Json::Type::Object) {
        auto avail = root["available"];
        if (avail.HasKey("best") && avail["best"].GetType() == Json::Type::Object) {
            g_bestUrl = GetStringField(avail["best"], "url");
            g_bestLabel = GetStringField(avail["best"], "label");
        }
        if (avail.HasKey("mxWr") && avail["mxWr"].GetType() == Json::Type::Object) {
            g_mxWrUrl = GetStringField(avail["mxWr"], "url");
            g_mxWrLabel = GetStringField(avail["mxWr"], "label");
        }
        if (avail.HasKey("local1") && avail["local1"].GetType() == Json::Type::Object) {
            g_local1Url = GetStringField(avail["local1"], "url");
            g_local1Label = GetStringField(avail["local1"], "label");
        }
    }

    if (root.HasKey("request") && root["request"].GetType() == Json::Type::Object) {
        auto reqObj = root["request"];
        int seq = GetIntField(reqObj, "seq", -1);
        string reqKey = GetStringField(reqObj, "reqKey");
        if (reqKey.Length == 0 && seq > 0) {
            reqKey = tostring(seq);
        }
        if (seq > 0 && reqKey != g_lastHandledReqKey) {
            g_lastHandledReqKey = reqKey;
            string mode = GetStringField(reqObj, "mode");
            if (mode == "off") {
                ClearActiveGhost(app);
                return;
            }
            string url = GetStringField(reqObj, "url");
            string label = GetStringField(reqObj, "label");
            if (url.Length > 0) {
                g_autoLoadedForMap = true;
                LoadGhostFromUrl(app, url, label.Length > 0 ? label : mode, reqKey);
                return;
            }
        }
    }

    if (S_AutoLoadBest && !g_autoLoadedForMap) {
        if (g_bestUrl.Length > 0) {
            g_autoLoadedForMap = true;
            LoadGhostFromUrl(app, g_bestUrl, g_bestLabel.Length > 0 ? g_bestLabel : "Best", "overlay");
        } else if (g_mxWrUrl.Length > 0) {
            g_autoLoadedForMap = true;
            LoadGhostFromUrl(app, g_mxWrUrl, g_mxWrLabel.Length > 0 ? g_mxWrLabel : "MX WR", "overlay");
        } else if (g_local1Url.Length > 0) {
            g_autoLoadedForMap = true;
            LoadGhostFromUrl(app, g_local1Url, g_local1Label.Length > 0 ? g_local1Label : "Local #1", "overlay");
        }
    }
}
#endif

void RenderMenu() {
    if (UI::MenuItem("\\$6cfInvasion Replays", "", S_ShowOverlay)) {
        S_ShowOverlay = !S_ShowOverlay;
    }
}

void RenderInterface() {
    if (!S_ShowOverlay) return;
    if (UI::Begin("Invasion Replays", S_ShowOverlay, UI::WindowFlags::AlwaysAutoResize)) {
        S_Enabled = UI::Checkbox("Enabled", S_Enabled);
        S_AutoLoadBest = UI::Checkbox("Auto-load best ghost", S_AutoLoadBest);
        UI::Separator();
        string shownApi = TrimTrailingSlash(S_ApiBaseUrl);
        if (shownApi.Length == 0) shownApi = g_detectedApiUrl;
        UI::Text("Server: " + (shownApi.Length > 0 ? shownApi : "Auto-detecting..."));
        UI::Text("Status: " + g_statusText);
        if (g_activeLabel.Length > 0) {
            UI::Text("Active: " + g_activeLabel);
        }
        UI::Separator();
        if (g_bestUrl.Length > 0 && UI::Button("Load Best: " + (g_bestLabel.Length > 0 ? g_bestLabel : "Best"))) {
            g_pendingUrl = g_bestUrl;
            g_pendingLabel = g_bestLabel.Length > 0 ? g_bestLabel : "Best";
        }
        if (g_mxWrUrl.Length > 0 && g_mxWrUrl != g_bestUrl && UI::Button("Load " + (g_mxWrLabel.Length > 0 ? g_mxWrLabel : "MX WR"))) {
            g_pendingUrl = g_mxWrUrl;
            g_pendingLabel = g_mxWrLabel.Length > 0 ? g_mxWrLabel : "MX WR";
        }
        if (g_local1Url.Length > 0 && g_local1Url != g_bestUrl && UI::Button("Load " + (g_local1Label.Length > 0 ? g_local1Label : "Local #1"))) {
            g_pendingUrl = g_local1Url;
            g_pendingLabel = g_local1Label.Length > 0 ? g_local1Label : "Local #1";
        }
        if (UI::Button("Clear Ghost")) {
            g_pendingClear = true;
        }
        UI::SameLine();
        if (UI::Button("Refresh")) {
            g_forcePoll = true;
        }
    }
    UI::End();
}

void Main() {
#if !MP4
    warn("[InvasionReplays] This plugin targets Openplanet for ManiaPlanet 4 (TrackMania 2).");
    return;
#else
    print("[InvasionReplays] Started (API: " + S_ApiBaseUrl + ")");
    uint lastPollAt = 0;

    while (true) {
        yield();
        if (!S_Enabled) {
            sleep(500);
            continue;
        }

        auto app = cast<CTrackMania>(GetApp());
        if (app is null) {
            sleep(500);
            continue;
        }

        string mapUid = GetCurrentMapUid(app);
        bool inPlayground = app.CurrentPlayground !is null;

        if (!inPlayground || mapUid.Length == 0) {
            if (g_lastMapUid.Length > 0) {
                g_lastMapUid = "";
                g_detectedApiUrl = "";
                g_autoLoadedForMap = false;
                @g_activeGhost = null;
                g_activeLabel = "";
                g_activeUrl = "";
                g_statusText = "Waiting for server map";
            }
            sleep(500);
            continue;
        }

        if (mapUid != g_lastMapUid) {
            g_lastMapUid = mapUid;
            g_autoLoadedForMap = false;
            @g_activeGhost = null;
            g_activeLabel = "";
            g_activeUrl = "";
            g_statusText = "Map changed, syncing...";
            g_forcePoll = true;
        }

        if (g_pendingClear && !g_busy) {
            g_pendingClear = false;
            bool hadGhost = g_activeGhost !is null || g_activeLabel.Length > 0;
            ClearActiveGhost(app);
            if (hadGhost) {
                ReportGhostStatus(app, "clear", true, "", "Ghost cleared");
            }
        }

        if (g_pendingUrl.Length > 0 && !g_busy) {
            string u = g_pendingUrl;
            string l = g_pendingLabel;
            g_pendingUrl = "";
            g_pendingLabel = "";
            LoadGhostFromUrl(app, u, l, "overlay");
        }

        uint now = Time::Now;
        uint interval = S_PollIntervalMs < 1500 ? 1500 : S_PollIntervalMs;
        if (!g_busy && (g_forcePoll || (now - lastPollAt) >= interval)) {
            g_forcePoll = false;
            lastPollAt = now;
            string login = GetLocalLogin(app);
            string serverLogin = GetServerLogin(app);
            if (login.Length > 0 && serverLogin.Length > 0) {
                PollInvasionApi(app, mapUid, login, serverLogin);
            }
        }
    }
#endif
}

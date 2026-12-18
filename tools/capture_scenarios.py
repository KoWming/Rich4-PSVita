#!/usr/bin/env python3
"""
Automated headless verification & 960x544 screenshot capture suite for RichMan 4 PS Vita.
Runs real gameplay flows in QuickJS-ng + software rasterizer and converts .ppm -> .png.
"""
import os
import subprocess
import sys
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
BIN = os.path.join(ROOT, "port", "build-desktop", "rich4_game")
DATA_DIR = "/tmp/r4_vita_verify"
OUT_DIR = "/mnt/c/Users/14218/.gemini/antigravity/brain/4c131d84-031b-454c-94fc-39dd4abe28c6/scratch/shots"

os.makedirs(DATA_DIR, exist_ok=True)
os.makedirs(OUT_DIR, exist_ok=True)


def run_case(name: str, frames: int, extra_args: list[str]):
    ppm = os.path.join(OUT_DIR, f"{name}.ppm")
    png = os.path.join(OUT_DIR, f"{name}.png")
    cmd = [BIN, "--root", os.path.join(ROOT, "port"), "--data", DATA_DIR, "--frames", str(frames), "--shot", ppm] + extra_args
    print(f"[verify] Running {name}...")
    res = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, check=False)
    if res.returncode != 0:
        print(res.stdout)
        print(res.stderr, file=sys.stderr)
        raise RuntimeError(f"{name} exited with code {res.returncode}")
    for line in (res.stdout + "\n" + res.stderr).splitlines():
        if "exception" in line.lower() or "fatal" in line.lower() or "error" in line.lower():
            print(f"  [log] {line}")
    im = Image.open(ppm)
    assert im.size == (960, 544), f"Unexpected screenshot size: {im.size}"
    im.save(png, "PNG")
    os.remove(ppm)
    print(f"[verify] Saved {png} ({os.path.getsize(png)//1024} KiB)")


def main():
    # 1. Title Screen
    run_case("01_title", 18, [])

    # 1b. PS Vita Controls Help Modal (showcases full glossy Vita button icon set!)
    run_case("01b_controls_help", 22, ["--btn", "3", "128", "--btn", "5", "128", "--btn", "7", "128", "--btn", "10", "2"])

    # 1c. Upstream-Faithful Title Screen Settings Sheet (.msg.sheet.sys-sheet, 2-column .sys-grid!)
    run_case("01c_options", 22, ["--btn", "3", "128", "--btn", "5", "128", "--btn", "10", "2"])

    # 2. New Game Setup Screen (press CIRCLE at frame 3 to enter Normal Setup)
    run_case("02_setup", 20, ["--btn", "3", "2"])

    # 3. Classic Taiwan Map Board (press CIRCLE at frame 3 -> Setup, START at frame 7 -> Launch Taiwan, let tiles & sprites stream and buildings populate)
    taiwan_eval = """
      (function(){
        var g = __r4App.game;
        if (g) {
          // Showcase owned lands at levels 0..5 + facility + cards/tools for rich visual verification
          for (var i = 0; i < Math.min(12, g.board.lands.length); i++) {
            g.board.lands[i].owner = (i % 4) + 1;
            g.board.lands[i].level = i % 6;
          }
          if (g.board.facilities[0]) { g.board.facilities[0].owner = 1; g.board.facilities[0].type = 1; g.board.facilities[0].level = 4; }
          g.players[0].cards = [1, 2, 5, 8, 13, 15];
          g.players[0].tools[0] = 2; g.players[0].tools[1] = 3; g.players[0].tools[6] = 1;
          g.players[0].points = 180;
          g.players[0].traffic = 2;
          if (__r4App.turnPrompt) { __r4App.turnPrompt.ask.maxDice = 3; __r4App.turnPrompt.diceCount = 3; }
        }
      })();
    """
    run_case(
        "03_taiwan_board",
        42,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "20", taiwan_eval],
    )

    # 3b. Buy Land Yes/No Modal over In-Game Shell (direct visual comparison!)
    yesno_eval = """
      (function(){
        var app = __r4App, g = app.game;
        if (g) {
          for (var i = 0; i < Math.min(12, g.board.lands.length); i++) {
            g.board.lands[i].owner = (i % 4) + 1;
            g.board.lands[i].level = i % 6;
          }
          app.modal = null;
          // Trigger an authentic buy-land yes/no dialog right over the board stage
          void app.handleAsk({ t: 'yesno', p: 0, kind: 'buy', text: '新竹市\\n\\n費用:1000元', price: 1000 }, app.sessionToken);
        }
      })();
    """
    run_case(
        "03b_yesno_buyland",
        42,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "22", yesno_eval],
    )

    # 3c. Mid-Dice-Tumble over Taiwan Board (directly proves ZERO green chroma-key box & crisp HD dice!)
    dice_tumble_eval = """
      (function(){
        var app = __r4App;
        if (app.board && app.game) {
          app.turnPrompt = null;
          app.board.diceAnim = {
            actorId: 0,
            values: [3, 5, 6],
            stage: 'tumble',
            t0: __r4.now() - 1800,
            durMs: 8000,
            sounded: true,
            done: function(){}
          };
        }
      })();
    """
    run_case(
        "03c_dice_tumble",
        42,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "28", dice_tumble_eval],
    )

    # 3d. Upstream layout-2 (右側=全部: Panel/0.4 compact + Minimap + Calendar) + Timed Status Strip (.ss) + Rain FX + Popup!
    hud_all_eval = """
      (function(){
        var app = __r4App, g = app.game;
        if (g) {
          for (var i = 0; i < Math.min(12, g.board.lands.length); i++) {
            g.board.lands[i].owner = (i % 4) + 1;
            g.board.lands[i].level = (i % 5) + 1;
          }
          g.players[1].prison = 3;
          g.players[0].insurance = 15;
          // Switch to upstream layout-2 (右側=全部: Panel/0.4 91px + Minimap 226px + Calendar 227px = 544px!)
          app.prefs.setLayout(2);
          app.prefs.setWeather(0);
          app.applyPrefs();
          var n = g.board.nodes[g.players[0].node - 1];
          if (n) app.board.addPopup(n.x, n.y, '+$12,000', 0xfffff07a, 9000);
        }
      })();
    """
    run_case(
        "03d_hud_all_status_weather",
        44,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "22", hud_all_eval],
    )

    # 3e. Map Target Picker with Upstream Translucent Golden .pick-hint Pill
    picker_eval = """
      (function(){
        var app = __r4App, g = app.game;
        if (g) {
          var spots = [];
          for (var i = 0; i < Math.min(6, g.board.lands.length); i++) {
            spots.push({ at: 'plot', id: g.board.lands[i].id + 2000, label: g.board.lands[i].name });
          }
          void app.board.startPick('選擇購地卡目標', spots, true, false);
        }
      })();
    """
    run_case(
        "03e_picker_golden",
        44,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "24", picker_eval],
    )

    # 4. Rotated Board + Character Speech Bubble + Square Info Tooltip + Minimap toggle (SELECT=2048)
    rot_speech_eval = """
      (function(){
        var app = __r4App, g = app.game;
        if (g) {
          for (var i = 0; i < Math.min(14, g.board.lands.length); i++) {
            g.board.lands[i].owner = (i % 4) + 1;
            g.board.lands[i].level = (i % 5) + 1;
          }
          app.board.rotateBy(2);
          var p = g.players[0];
          void app.board.showSpeech({
            actorId: 0, character: p.character, expr: 7,
            speakerName: g.name(0), speakerColor: 0xe84848,
            text: '哈哈！整條街都是我的摩天大樓，歡迎大家來付過路費！',
            holdMs: 9000, blocking: false
          });
          var l = g.board.lands[2];
          if (l) {
            var info = app.board.describeAt(l.x, l.y);
            if (info) app.board.infoPopup = { wx: info.x, wy: info.y, lines: info.lines, untilMs: __r4.now() + 9000 };
          }
        }
      })();
    """
    run_case(
        "04_board_rotated_speech",
        45,
        ["--btn", "3", "2", "--btn", "7", "1024", "--btn", "18", "2048", "--eval-at", "22", rot_speech_eval],
    )

    # 5. Card Hand Drawer (press SQUARE = 4 during turn to open Choose Card Modal!)
    cards_eval = """
      (function(){
        var g = __r4App.game;
        if (g) {
          g.players[0].cards = [1, 3, 4, 6, 9, 12, 15, 21, 29];
          g.players[0].points = 260;
          if (__r4App.turnPrompt) __r4App.turnPrompt.ask.canUseCard = true;
        }
      })();
    """
    run_case(
        "05_cards_drawer",
        42,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "20", cards_eval, "--btn", "26", "4"],
    )

    # 5b. Large Facility Construction Picker (5 HD building icons from Data/0517.4 + warm cream description bar)
    facility_eval = """
      (function(){
        var app = __r4App, g = app.game;
        if (g) {
          app.modal = null;
          void app.handleAsk({ t: 'facility-type', p: 0, price: 3000, title: '選擇大型建築', cancellable: true }, app.sessionToken);
        }
      })();
    """
    run_case(
        "05b_facility",
        44,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "22", facility_eval],
    )

    # 5c. Query / Player Info Screen (Upstream 3-page Assets / Property / Stocks with visual tools & card chips)
    query_eval = """
      (function(){
        var app = __r4App, g = app.game;
        if (g) {
          for (var i = 0; i < 6; i++) {
            g.board.lands[i].owner = 1;
            g.board.lands[i].level = (i % 4) + 1;
          }
          g.players[0].cards = [1, 3, 5, 8, 12, 15, 21];
          g.players[0].tools[0] = 2; g.players[0].tools[1] = 3; g.players[0].tools[4] = 1; g.players[0].tools[7] = 2;
          g.players[0].points = 340;
          g.players[0].insurance = 15;
          app.triggerToolbarAction(6);
        }
      })();
    """
    run_case(
        "05c_query_info",
        42,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "22", query_eval],
    )

    # 5d. Card & Tool Shop (Panel/10 witch shopkeeper + golden shelf + 已售出 badge + Vita L/R icons)
    shop_eval = """
      (function(){
        var app = __r4App, g = app.game;
        if (g) {
          g.players[0].points = 280;
          g.players[0].cards = [1, 4, 8];
          g.players[0].tools[0] = 2;
          app.modal = null;
          void app.handleAsk({ t: 'shop', p: 0, cards: [1, 5, 0, 12, 18, 25], tools: [1, 2, 5, 8, 0, 11], points: 280 }, app.sessionToken);
        }
      })();
    """
    run_case(
        "05d_shop",
        46,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "22", shop_eval],
    )

    # 5e. Bank Counter Hall (Panel/23 hall + Account Card + ATM green slider + upstream quick chips)
    bank_eval = """
      (function(){
        var app = __r4App, g = app.game;
        if (g) {
          g.players[0].cash = 85000;
          g.players[0].bank = 120000;
          g.players[0].loan = 20000;
          app.modal = null;
          void app.handleAsk({ t: 'bank', p: 0, counter: true, maxLoan: 150000, canWithdraw: true, canBorrow: true }, app.sessionToken);
        }
      })();
    """
    run_case(
        "05e_bank",
        46,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "22", bank_eval],
    )

    # 5f. Lottery Ticket Bar & 9x4 Rose-Marble Board (Panel/12 cheetah girl + animated Panel/14 jackpot + sold portraits)
    lottery_eval = """
      (function(){
        var app = __r4App, g = app.game;
        if (g) {
          g.places.lottery[2] = 1;
          g.places.lottery[7] = 2;
          g.places.lottery[14] = 3;
          g.places.lottery[22] = 1;
          g.places.lottery[30] = 4;
          app.modal = null;
          void app.handleAsk({ t: 'lottery', p: 0, taken: [3, 8, 15, 23, 31], pool: 185000, price: 2500 }, app.sessionToken);
        }
      })();
    """
    run_case(
        "05f_lottery",
        46,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "22", lottery_eval],
    )

    # 5g. Night-Market Black Market Stall (5 glowing lanterns + 3x2 cards + frosted empty slots)
    bm_eval = """
      (function(){
        var app = __r4App, g = app.game;
        if (g) {
          g.players[0].cash = 92000;
          if (!g.blackMarket.listings.length) {
            g.blackMarket.listings.push(
              { kind: 'tool', id: 7, base: 100000, since: g.date },
              { kind: 'card', id: 25, base: 30000, since: g.date },
              { kind: 'land', id: 1, base: 50000, since: g.date },
              { kind: 'tool', id: 11, base: 60000, since: g.date }
            );
          }
          app.modal = null;
          void app.handleAsk({ t: 'black-market', p: 0 }, app.sessionToken);
        }
      })();
    """
    run_case(
        "05g_black_market",
        44,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "22", bm_eval],
    )

    # 5h. In-Game System Settings Sheet (toolbar 系統 icon: 2-column .sys-grid + 曲目 track selector + 投降/回到標題/關閉)
    sys_eval = """
      (function(){
        var app = __r4App;
        if (app && app.game) {
          app.triggerToolbarAction(1);
        }
      })();
    """
    run_case(
        "05h_ingame_system",
        42,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "24", sys_eval],
    )

    # 5i. News Event Board (aligned to upstream screens/news.ts + news.css; mirrors user screenshot!)
    news_eval = """
      (function(){
        var app = __r4App;
        if (app && app.game) {
          app.modal = null;
          void app.handleFx({
            t: 'fx',
            kind: 'news',
            p: 0,
            data: {
              category: '財經新聞',
              id: 1,
              text: '台灣人壽海外投資虧損，股價重挫跌停！',
              faces: [{ p: 0, amount: -12000 }, { p: 1, amount: 8000 }]
            }
          }, app.sessionToken);
        }
      })();
    """
    run_case(
        "05i_news_board",
        44,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "24", news_eval],
    )

    # 5j. Fate Event Board (upstream purple fate.png + exact inner photo window + crisp white text)
    fate_eval = """
      (function(){
        var app = __r4App;
        if (app && app.game) {
          app.modal = null;
          void app.handleFx({
            t: 'fx',
            kind: 'fate',
            p: 0,
            data: {
              title: '命運',
              id: 0,
              text: '撿到皮夾歸還失主，獲得感謝禮金 3,000 元！'
            }
          }, app.sessionToken);
        }
      })();
    """
    run_case(
        "05j_fate_board",
        44,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "24", fate_eval],
    )

    # 5k. Facility Fortune Wheel (upstream screens/wheel.ts side-by-side .msg + Panel/68..71 wheel & Angel)
    wheel_eval = """
      (function(){
        var app = __r4App;
        if (app && app.game) {
          app.modal = null;
          void app.handleAsk({ t: 'wheel', p: 0, kind: 1, name: '阿土伯', start: 2 }, app.sessionToken);
        }
      })();
    """
    run_case(
        "05k_wheel",
        46,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "24", wheel_eval],
    )

    # 5l. God Slot Machine (upstream screens/slot-machine.ts side-by-side .msg + REAL Panel/67 machine/reels/lever)
    slot_eval = """
      (function(){
        var app = __r4App;
        if (app && app.game) {
          app.modal = null;
          void app.handleAsk({ t: 'slot-machine', p: 0, god: 2, big: true }, app.sessionToken);
        }
      })();
    """
    run_case(
        "05l_slot_machine",
        46,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "24", slot_eval],
    )

    # 5m. Monthly Bank Interest & Ranking Report (upstream screens/month-report.ts + Panel/25 Bank Hall & Host Girl)
    month_eval = """
      (function(){
        var app = __r4App;
        if (app && app.game) {
          app.game.players[0].bank = 120000;
          app.game.players[1].bank = 85000;
          app.game.players[2].bank = 50000;
          app.game.players[2].loan = 20000;
          app.game.players[3].bank = 62000;
          app.modal = null;
          void app.handleFx({ t: 'fx', kind: 'month-report', data: { champion: 0, unlucky: 2 } }, app.sessionToken);
        }
      })();
    """
    run_case(
        "05m_month_report",
        46,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "24", month_eval],
    )

    # 5n. Arcade Mini-Game (Penguin Dig in glossy upstream .msg frame + countdown progress bar)
    minigame_eval = """
      (function(){
        var app = __r4App;
        if (app && app.game) {
          app.modal = null;
          void app.handleAsk({ t: 'mini-game', p: 0, game: 6 }, app.sessionToken);
        }
      })();
    """
    run_case(
        "05n_minigame",
        46,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "24", minigame_eval],
    )

    # 9. Tokyo Remake Board
    tokyo_eval = """
      (function(){
        var tf = __r4App.titleFlow;
        tf.mode = 'setup';
        tf.setKind('custom');
        tf.selectedMapId = 100;
      })();
    """
    tokyo_populate = """
      (function(){
        var g = __r4App.game;
        if (g) {
          for (var i = 0; i < Math.min(18, g.board.lands.length); i++) {
            g.board.lands[i].owner = (i % 4) + 1;
            g.board.lands[i].level = (i % 5) + 1;
          }
        }
      })();
    """
    run_case(
        "09_tokyo_board",
        48,
        ["--eval-at", "2", tokyo_eval, "--btn", "6", "1024", "--eval-at", "20", tokyo_populate],
    )

    # 6. Tycoon Mode (5-City 12-Player Tokyo Board)
    # CIRCLE (2) enters New-Game Sheet, SELECT (2048) x2 selects 大富豪模式, START (1024) launches World!
    run_case(
        "07_tokyo_tycoon_board",
        48,
        ["--btn", "3", "2", "--btn", "6", "2048", "--btn", "9", "2048", "--btn", "12", "1024"],
    )

    # 7. Nationwide 60-Stock Market inside Tycoon Mode (with realistic multi-day K-line history!)
    stock_eval = """
      (function(){
        var app = __r4App, tp = app.turnPrompt;
        if (app.game && app.game.stocks) {
          var st = app.game.stocks;
          // Seed 18 realistic daily closes on stock[0] so candlestick + 5-day MA renders richly
          var base = st.stocks[0].price;
          var curve = [0.84, 0.87, 0.85, 0.89, 0.94, 0.91, 0.96, 1.02, 0.99, 1.05, 1.08, 1.04, 1.11, 1.09, 1.06, 1.12, 1.08, 1.0];
          st.cursor = 0;
          for (var k = 0; k < curve.length; k++) {
            st.stocks[0].history[k] = Math.round(base * curve[k] * 10) / 10;
          }
          st.cursor = curve.length;
        }
        if (tp) {
          tp.resolve({ action: 'stock' });
        }
      })();
    """
    run_case(
        "06_stock_market",
        86,
        ["--btn", "3", "2", "--btn", "6", "2048", "--btn", "9", "2048", "--btn", "12", "1024", "--eval-at", "66", stock_eval],
    )

    # 7b. Stock Market Multi-Player Holdings Table (SELECT toggle + Chairman gold highlight!)
    stock_holders_eval = """
      (function(){
        var app = __r4App, tp = app.turnPrompt;
        if (app.game && app.game.stocks) {
          var st = app.game.stocks;
          st.holdings[0][0].shares = 4500;
          st.holdings[1][0].shares = 1200;
          st.holdings[2][1].shares = 3000;
          st.holdings[0][2].shares = 2000;
          if (app.game.board.companies[0]) app.game.board.companies[0].controller = 1;
        }
        if (tp) {
          tp.resolve({ action: 'stock' });
        }
      })();
    """
    run_case(
        "06b_stock_holders",
        86,
        [
            "--btn", "3", "2",
            "--btn", "6", "2048",
            "--btn", "9", "2048",
            "--btn", "12", "1024",
            "--eval-at", "66", stock_holders_eval,
            "--btn", "76", "2048",
        ],
    )

    # 8. Save & Load Manager (press START = 1024 during turn, Down = 32 to Save, CIRCLE = 2 to open Save Slots, CIRCLE = 2 to save into Slot 1!)
    run_case(
        "08_save_slots",
        88,
        [
            "--btn", "3", "2",
            "--btn", "6", "2048",
            "--btn", "9", "2048",
            "--btn", "12", "1024",
            "--btn", "66", "1024",
            "--btn", "70", "32",
            "--btn", "74", "2",
            "--btn", "78", "2",
        ],
    )

    # 9. Tool / High-Tier Card 4-Shot Letterbox Cinematic (missile cinema with painted shot-1.jpg + portrait + title!)
    cinema_eval = """
      (function(){
        var app = __r4App;
        if (app.game) {
          app.modal = null;
          void app.handleFx({ t: 'fx', kind: 'cinema', p: 0, data: { key: 'missile' } }, app.sessionToken);
        }
      })();
    """
    run_case(
        "05o_tool_cinema",
        38,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "22", cinema_eval],
    )

    # 10. Epic 5-Shot Orbital ICBM Flight Cutscene (maps/remake/icbm/shot-1.png + letterbox + sparks!)
    icbm_eval = """
      (function(){
        var app = __r4App;
        if (app.game) {
          app.modal = null;
          void app.handleFx({ t: 'fx', kind: 'icbm', p: 0, data: { from: '東京', city: '大阪', target: '阿土伯', mapId: 101, x: 1100, y: 1100, size: 2304 } }, app.sessionToken);
        }
      })();
    """
    run_case(
        "05p_icbm_flight",
        38,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "22", icbm_eval],
    )

    # 11. 3D Flip-In Card Reveal Overlay (card-fx.ts starburst + front art + player badge!)
    card_reveal_eval = """
      (function(){
        var app = __r4App;
        if (app.game) {
          app.modal = null;
          void app.handleFx({ t: 'fx', kind: 'card', p: 0, data: { card: 9 } }, app.sessionToken);
        }
      })();
    """
    run_case(
        "05q_card_reveal",
        56,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "22", card_reveal_eval],
    )

    # 12. Event Result Box + Live Vector Map Event FX (coins raining onto player + green Award result sheet!)
    event_res_eval = """
      (function(){
        var app = __r4App;
        if (app.game) {
          app.modal = null;
          void app.handleFx({
            t: 'fx',
            kind: 'event-result',
            p: 0,
            data: {
              fx: 'award',
              title: '財經新聞',
              head: '熱心公益獲市府表揚，頒發獎金 10,000 元！',
              lines: [
                { p: 0, text: '獲得市府表揚獎金', amount: 10000 },
                { p: 1, text: '同街地產增值紅利', amount: 3500 }
              ]
            }
          }, app.sessionToken);
        }
      })();
    """
    run_case(
        "05r_event_result_fx",
        46,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "22", event_res_eval],
    )

    # 13. On-Board Robot Worker (Data#553) Mid-Construction Alignment Check (must sit centered ON the target lot, not below map!)
    robot_fx_eval = """
      (function(){
        var app = __r4App, g = app.game;
        if (g && g.board.lands[2]) {
          var l = g.board.lands[2];
          l.owner = 1;
          l.level = 2;
          app.turnPrompt = null;
          app.modal = null;
          app.board.finishAllWaits();
          app.board.marks.clear();
          app.board.marks.add(l.id + 2000);
          app.board.follow = null;
          app.board.cam.x = l.x;
          app.board.cam.y = l.y;
          app.board.keepOnBoard();
          // Start Data#553 centered on lot l, warming its sheets cleanly
          void app.board.playClipFx(553, l.x, l.y, { blocking: false });
        }
      })();
    """
    robot_fx_mid = """
      (function(){
        var app = __r4App, g = app.game;
        if (g && g.board.lands[2] && app.board && app.board.fxList && app.board.fxList.length) {
          var l = g.board.lands[2];
          app.turnPrompt = null;
          app.board.follow = null;
          app.board.glide = null;
          app.board.cam.x = l.x;
          app.board.cam.y = l.y;
          app.board.keepOnBoard();
          var fx = app.board.fxList[0];
          fx.waitReady = false;
          fx.t0 = __r4.now() - fx.durMs * 0.50;
        }
      })();
    """
    run_case(
        "05s_robot_worker_fx",
        62,
        ["--btn", "3", "2", "--btn", "7", "1024", "--eval-at", "40", robot_fx_eval, "--eval-at", "60", robot_fx_mid],
    )

    print("[verify] ALL SCENARIOS COMPLETED CLEANLY!")


if __name__ == "__main__":
    main()

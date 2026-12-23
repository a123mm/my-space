export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    if (path.startsWith('/api/')) {
      try {
        let body = {};
        if (method === 'POST' || method === 'PUT') {
          body = await request.json().catch(() => ({}));
        }

        const getAuthUser = async () => {
          const h = request.headers.get('Authorization') || '';
          const token = h.startsWith('Bearer ') ? h.slice(7) : null;
          if (!token) return null;
          return await env.DB.prepare('SELECT u.* FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.token = ?').bind(token).first();
        };

        const hashPwd = async (pwd, salt) => {
          const data = new TextEncoder().encode(pwd + salt);
          const hashBuffer = await crypto.subtle.digest('SHA-256', data);
          return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
        };

        const makeToken = () => crypto.randomUUID().replace(/-/g, '');
        const publicUser = (u) => ({ username: u.username, nick: u.nick, avatar: u.avatar, bio: u.bio, cover: u.cover || '', signature: u.signature || '', created: u.created_at, visits: u.visits || 0 });

        // 等级档位：按 total 取达到的最高档
        const LEVELS = [[0, '青铜', '🥉'], [500, '白银', '🥈'], [1500, '黄金', '🥇'], [3000, '铂金', '💎'], [6000, '钻石', '💠'], [10000, '王者', '👑']];
        // 带统计的用户信息：总分 / 游戏数 / 等级 / 徽章
        const withStats = async (u) => {
          const row = await env.DB.prepare('SELECT COALESCE(SUM(score), 0) AS total, COUNT(*) AS games FROM scores WHERE user_id = ?').bind(u.id).first();
          const total = row?.total || 0;
          const games = row?.games || 0;
          let level = { name: '青铜', icon: '🥉' };
          for (const [min, name, icon] of LEVELS) { if (total >= min) level = { name, icon }; }
          const badges = [];
          if (games >= 5) badges.push({ id: 'g5', icon: '🎮', name: '五游戏达人' });
          if (games >= 20) badges.push({ id: 'g20', icon: '🕹️', name: '游戏狂人' });
          if (total >= 1500) badges.push({ id: 's1500', icon: '🏅', name: '千分俱乐部' });
          if (total >= 6000) badges.push({ id: 's6000', icon: '🏆', name: '六千大佬' });
          return { ...publicUser(u), total, level, badges };
        };

        // 注册
        if (path === '/api/register' && method === 'POST') {
          const { username, password, nick, securityQuestion, securityAnswer } = body;
          if (!username || username.length < 2 || username.length > 12) return Response.json({ error: '用户名需要 2-12 个字符' }, { status: 400 });
          if (!password || password.length < 4) return Response.json({ error: '密码至少 4 位' }, { status: 400 });
          if (!securityQuestion || !securityAnswer) return Response.json({ error: '请填写密保问题和答案' }, { status: 400 });
          if (await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first()) return Response.json({ error: '用户名已存在' }, { status: 400 });

          const salt = crypto.randomUUID().replace(/-/g, '');
          const hash = await hashPwd(password, salt);
          const ansHash = await hashPwd(securityAnswer.toLowerCase().trim(), salt);
          
          const info = await env.DB.prepare('INSERT INTO users (username, password_hash, salt, nick, security_question, security_answer, created_at, visits) VALUES (?, ?, ?, ?, ?, ?, ?, 0)')
            .bind(username, hash, salt, nick || username, securityQuestion, ansHash, Date.now()).run();

          const userId = info.meta.last_row_id || info.last_row_id;
          const token = makeToken();
          await env.DB.prepare('INSERT INTO tokens (token, user_id) VALUES (?, ?)').bind(token, userId).run();
          const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();
          return Response.json({ token, user: await withStats(user) });
        }

        // 登录
        if (path === '/api/login' && method === 'POST') {
          const { username, password } = body;
          const user = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
          if (!user || await hashPwd(password, user.salt) !== user.password_hash) return Response.json({ error: '账号或密码不对' }, { status: 400 });
          const token = makeToken();
          await env.DB.prepare('INSERT INTO tokens (token, user_id) VALUES (?, ?)').bind(token, user.id).run();
          return Response.json({ token, user: await withStats(user) });
        }

        // 获取密保问题
        if (path === '/api/forgot/question' && method === 'GET') {
          const username = url.searchParams.get('username');
          if (!username) return Response.json({ error: '请输入用户名' }, { status: 400 });
          const user = await env.DB.prepare('SELECT security_question FROM users WHERE username = ?').bind(username).first();
          if (!user) return Response.json({ error: '用户不存在' }, { status: 404 });
          if (!user.security_question) return Response.json({ error: '该账号未设置密保问题，无法找回' }, { status: 400 });
          return Response.json({ question: user.security_question });
        }

        // 重置密码
        if (path === '/api/forgot/reset' && method === 'POST') {
          const { username, answer, newPassword } = body;
          if (!newPassword || newPassword.length < 4) return Response.json({ error: '新密码至少 4 位' }, { status: 400 });
          const user = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
          if (!user) return Response.json({ error: '用户不存在' }, { status: 404 });
          
          const ansHash = await hashPwd(answer.toLowerCase().trim(), user.salt);
          if (ansHash !== user.security_answer) return Response.json({ error: '密保答案不对' }, { status: 400 });
          
          const newSalt = crypto.randomUUID().replace(/-/g, '');
          const newHash = await hashPwd(newPassword, newSalt);
          await env.DB.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?').bind(newHash, newSalt, user.id).run();
          
          await env.DB.prepare('DELETE FROM tokens WHERE user_id = ?').bind(user.id).run();
          
          return Response.json({ ok: true, message: '密码重置成功，请重新登录' });
        }

        // 需要登录的接口
        const user = await getAuthUser();
        if (!user) return Response.json({ error: '请先登录' }, { status: 401 });

        if (path === '/api/me' && method === 'GET') return Response.json({ user: await withStats(user) });

        if (path === '/api/profile' && method === 'PUT') {
          const { nick, avatar, bio, cover, signature } = body;
          const newCover = cover !== undefined ? String(cover).slice(0, 300) : (user.cover || '');
          const newSignature = signature !== undefined ? String(signature).slice(0, 100) : (user.signature || '');
          try {
            await env.DB.prepare('UPDATE users SET nick = ?, avatar = ?, bio = ?, cover = ?, signature = ? WHERE id = ?')
              .bind(nick || user.nick, avatar || user.avatar, bio !== undefined ? bio : user.bio, newCover, newSignature, user.id).run();
          } catch (e) {
            // 容错：cover/signature 列未建时退回旧字段更新
            await env.DB.prepare('UPDATE users SET nick = ?, avatar = ?, bio = ? WHERE id = ?')
              .bind(nick || user.nick, avatar || user.avatar, bio !== undefined ? bio : user.bio, user.id).run();
          }
          const updated = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
          return Response.json({ user: await withStats(updated) });
        }

        // 查看别人的主页
        if (path.startsWith('/api/profile/') && method === 'GET') {
          const targetUsername = path.split('/')[3];
          const targetUser = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(targetUsername).first();
          if (!targetUser) return Response.json({ error: '用户不存在' }, { status: 404 });
          
          await env.DB.prepare('UPDATE users SET visits = COALESCE(visits, 0) + 1 WHERE id = ?').bind(targetUser.id).run();
          // 记录访客足迹（看自己主页不记；容错：表未建时不影响主页）
          if (user.username !== targetUsername) {
            try {
              await env.DB.prepare('INSERT INTO visits_log (visitor, owner, at) VALUES (?, ?, ?)')
                .bind(user.username, targetUsername, Date.now()).run();
            } catch (e) {}
          }
          
          const msgs = await env.DB.prepare('SELECT * FROM messages WHERE receiver = ? ORDER BY created_at DESC LIMIT 50').bind(targetUsername).all();
          return Response.json({ 
            user: { ...(await withStats(targetUser)), visits: (targetUser.visits || 0) + 1 },
            messages: msgs.results 
          });
        }

        // 发送留言
        if (path === '/api/messages' && method === 'POST') {
          const { receiver, content } = body;
          if (!receiver || !content || !content.trim()) return Response.json({ error: '参数不对' }, { status: 400 });
          await env.DB.prepare('INSERT INTO messages (sender, receiver, content, created_at) VALUES (?, ?, ?, ?)')
            .bind(user.username, receiver, content.slice(0, 200), Date.now()).run();
          return Response.json({ ok: true });
        }

        if (path === '/api/score' && method === 'POST') {
          const { game, score } = body;
          if (!game || typeof score !== 'number') return Response.json({ error: '参数不对' }, { status: 400 });
          const existing = await env.DB.prepare('SELECT score FROM scores WHERE user_id = ? AND game = ?').bind(user.id, game).first();
          if (!existing || score > existing.score) {
            await env.DB.prepare('INSERT OR REPLACE INTO scores (user_id, game, score) VALUES (?, ?, ?)').bind(user.id, game, score).run();
            // 创新高记入全站动态（容错：表未建时不影响记分）
            try {
              await env.DB.prepare('INSERT INTO activity (username, kind, detail, at) VALUES (?, ?, ?, ?)')
                .bind(user.username, 'score', game + ' ' + score, Date.now()).run();
            } catch (e) {}
          }
          return Response.json({ ok: true });
        }

        if (path === '/api/scores' && method === 'GET') {
          const rows = await env.DB.prepare('SELECT game, score FROM scores WHERE user_id = ?').bind(user.id).all();
          const scores = {};
          rows.results.forEach(r => { scores[r.game] = r.score; });
          return Response.json({ scores });
        }

        if (path === '/api/leaderboard' && method === 'GET') {
          const users = await env.DB.prepare('SELECT id, username, nick, avatar, visits FROM users').all();
          const scores = await env.DB.prepare('SELECT user_id, game, score FROM scores').all();
          const scoreMap = {};
          scores.results.forEach(s => { if (!scoreMap[s.user_id]) scoreMap[s.user_id] = {}; scoreMap[s.user_id][s.game] = s.score; });
          const list = users.results.map(u => {
            const sc = scoreMap[u.id] || {};
            const total = Object.values(sc).reduce((a, b) => a + b, 0);
            return { username: u.username, nick: u.nick, avatar: u.avatar, visits: u.visits || 0, total, games: sc };
          }).sort((a, b) => b.total - a.total).slice(0, 20);
          return Response.json({ list });
        }

        // 注销账户
        if (path === '/api/delete-account' && method === 'POST') {
          // 删除用户
          await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id).run();
          // 删除该用户的 Token
          await env.DB.prepare('DELETE FROM tokens WHERE user_id = ?').bind(user.id).run();
          // 删除该用户的游戏分数
          await env.DB.prepare('DELETE FROM scores WHERE user_id = ?').bind(user.id).run();
          // 删除该用户发送和接收的所有留言
          await env.DB.prepare('DELETE FROM messages WHERE sender = ? OR receiver = ?').bind(user.username, user.username).run();
          
          return Response.json({ ok: true, message: '账户已成功注销' });
        }

                // 查询签到状态
        if (path === '/api/signin/status' && method === 'GET') {
          const today = new Date().toISOString().slice(0, 10);
          const todayRow = await env.DB.prepare(
            'SELECT 1 FROM signins WHERE user_id = ? AND date = ?'
          ).bind(user.id, today).first();
          const totalRow = await env.DB.prepare(
            'SELECT COUNT(*) as cnt FROM signins WHERE user_id = ?'
          ).bind(user.id).first();
          const total = totalRow?.cnt || 0;

          // 计算连续天数
          let streak = 0;
          if (total > 0) {
            const dates = await env.DB.prepare(
              'SELECT date FROM signins WHERE user_id = ? ORDER BY date DESC LIMIT 30'
            ).bind(user.id).all();
            const list = dates.results.map(r => r.date);
            let check = new Date();
            const todayStr = check.toISOString().slice(0, 10);
            if (!list.includes(todayStr)) {
              check.setDate(check.getDate() - 1);
            }
            for (let i = 0; i < 30; i++) {
              const d = check.toISOString().slice(0, 10);
              if (list.includes(d)) {
                streak++;
                check.setDate(check.getDate() - 1);
              } else {
                break;
              }
            }
          }

          return Response.json({ signed: !!todayRow, total, streak });
        }

        // 签到
        if (path === '/api/signin' && method === 'POST') {
          const today = new Date().toISOString().slice(0, 10);
          const exists = await env.DB.prepare(
            'SELECT 1 FROM signins WHERE user_id = ? AND date = ?'
          ).bind(user.id, today).first();

          if (exists) {
            return Response.json({ error: '今天已经签过啦！' }, { status: 400 });
          }

          await env.DB.prepare(
            'INSERT INTO signins (user_id, date, created_at) VALUES (?, ?, ?)'
          ).bind(user.id, today, Date.now()).run();

          // 把签到积分累加到 scores 表（每条签到 = 10 分）
          const totalRow = await env.DB.prepare(
            'SELECT COUNT(*) as cnt FROM signins WHERE user_id = ?'
          ).bind(user.id).first();
          const total = totalRow?.cnt || 0;
          const points = total * 10;

          await env.DB.prepare(`
            INSERT INTO scores (user_id, game, score) VALUES (?, 'signin', ?)
            ON CONFLICT(user_id, game) DO UPDATE SET score = excluded.score
          `).bind(user.id, points).run();

          // 签到成功记入全站动态（容错：表未建时不影响签到）
          try {
            await env.DB.prepare('INSERT INTO activity (username, kind, detail, at) VALUES (?, ?, ?, ?)')
              .bind(user.username, 'signin', '每日签到', Date.now()).run();
          } catch (e) {}

          return Response.json({ ok: true, points, total });
        }

        // 查看公告（容错：表不存在时返回 null，不影响其他功能）
        if (path === '/api/announcement' && method === 'GET') {
          try {
            const row = await env.DB.prepare(
              'SELECT content, created_at FROM announcements ORDER BY created_at DESC LIMIT 1'
            ).first();
            return Response.json({ announcement: row || null });
          } catch (e) {
            return Response.json({ announcement: null });
          }
        }

        // 发布公告（仅站长 666 可发）
        if (path === '/api/announcement' && method === 'POST') {
          if (user.username !== '666') {
            return Response.json({ error: '只有站长能发公告' }, { status: 403 });
          }
          const { content } = body;
          if (!content || !content.trim()) {
            return Response.json({ error: '内容不能为空' }, { status: 400 });
          }
          try {
            await env.DB.prepare(
              'INSERT INTO announcements (content, created_at) VALUES (?, ?)'
            ).bind(content.trim().slice(0, 200), Date.now()).run();
            return Response.json({ ok: true });
          } catch (e) {
            return Response.json({ error: '公告表未创建，请先在 D1 执行建表 SQL' }, { status: 500 });
          }
        }

        // ===== 联机对战（五子棋）=====
        // 创建房间
        if (path === '/api/online/create' && method === 'POST') {
          const roomId = Math.random().toString(36).slice(2, 6).toUpperCase();
          await env.DB.prepare(
            'INSERT INTO online_rooms (room_id, host, host_color, guest, status, board, turn, updated_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?)'
          ).bind(roomId, user.username, 'black', 'waiting', '[]', 'black', Date.now()).run();
          return Response.json({ roomId, color: 'black' });
        }

        // 加入房间
        if (path === '/api/online/join' && method === 'POST') {
          const { roomId } = body;
          if (!roomId) return Response.json({ error: '请输入房间号' }, { status: 400 });
          const room = await env.DB.prepare('SELECT * FROM online_rooms WHERE room_id = ?').bind(roomId.toUpperCase()).first();
          if (!room) return Response.json({ error: '房间不存在' }, { status: 404 });
          if (room.guest && room.guest !== user.username) return Response.json({ error: '房间已满' }, { status: 400 });
          if (!room.guest) {
            await env.DB.prepare('UPDATE online_rooms SET guest = ?, status = ? WHERE room_id = ?')
              .bind(user.username, 'playing', roomId.toUpperCase()).run();
          }
          return Response.json({ roomId: roomId.toUpperCase(), color: room.host === user.username ? 'black' : 'white' });
        }

        // 查询房间状态（轮询用）
        if (path === '/api/online/state' && method === 'GET') {
          const roomId = url.searchParams.get('room');
          const room = await env.DB.prepare('SELECT * FROM online_rooms WHERE room_id = ?').bind(roomId).first();
          if (!room) return Response.json({ error: '房间不存在' }, { status: 404 });
          let board = [];
          try { board = JSON.parse(room.board || '[]'); } catch (e) {}
          let moves = [];
          try { moves = JSON.parse(room.moves || '[]'); } catch (e) {}
          return Response.json({
            host: room.host, guest: room.guest, status: room.status,
            board, moves, turn: room.turn,
            host_color: room.host_color,
            winner: room.winner || ''
          });
        }

        // 落子
        if (path === '/api/online/move' && method === 'POST') {
          const { roomId, r, c, color } = body;
          const room = await env.DB.prepare('SELECT * FROM online_rooms WHERE room_id = ?').bind(roomId).first();
          if (!room) return Response.json({ error: '房间不存在' }, { status: 404 });
          if (room.status !== 'playing') return Response.json({ error: '对战未开始' }, { status: 400 });
          if (room.turn !== color) return Response.json({ error: '还没轮到你' }, { status: 400 });
          let board = [];
          try { board = JSON.parse(room.board || '[]'); } catch (e) {}
          let moves = [];
          try { moves = JSON.parse(room.moves || '[]'); } catch (e) {}
          if (!board[r] || board[r][c]) return Response.json({ error: '不能下这里' }, { status: 400 });
          // 落子权限：黑=host，白=guest
          const isHost = user.username === room.host;
          const isGuest = user.username === room.guest;
          if ((color === 'black' && !isHost) || (color === 'white' && !isGuest)) {
            return Response.json({ error: '你不是这一方' }, { status: 403 });
          }
          // 五子棋胜利判断
          const check = (dr, dc) => {
            let n = 1;
            for (let s = 1; s < 5; s++) {
              const nr = r + dr * s, nc = c + dc * s;
              if (nr < 0 || nr >= 15 || nc < 0 || nc >= 15 || board[nr]?.[nc] !== color) break;
              n++;
            }
            for (let s = 1; s < 5; s++) {
              const nr = r - dr * s, nc = c - dc * s;
              if (nr < 0 || nr >= 15 || nc < 0 || nc >= 15 || board[nr]?.[nc] !== color) break;
              n++;
            }
            return n >= 5;
          };
          const win = [[0,1],[1,0],[1,1],[1,-1]].some(([dr,dc]) => check(dr,dc));
          board[r] = board[r] || [];
          board[r][c] = color;
          moves.push({ r, c, color });
          const nextTurn = color === 'black' ? 'white' : 'black';
          await env.DB.prepare(
            'UPDATE online_rooms SET board = ?, moves = ?, turn = ?, status = ?, updated_at = ? WHERE room_id = ?'
          ).bind(JSON.stringify(board), JSON.stringify(moves), nextTurn, win ? 'finished' : 'playing', Date.now(), roomId).run();
          return Response.json({ ok: true, win });
        }

        // ===== 访客足迹 / 联机悔棋·认输·聊天 =====
        // 我的最近访客（按 visitor 去重保留最新，最多 20 条）
        if (path === '/api/visitors' && method === 'GET') {
          try {
            const rows = await env.DB.prepare(
              'SELECT v.visitor, MAX(v.at) AS at, u.nick, u.avatar FROM visits_log v LEFT JOIN users u ON u.username = v.visitor WHERE v.owner = ? GROUP BY v.visitor ORDER BY at DESC LIMIT 20'
            ).bind(user.username).all();
            const visitors = rows.results.map(r => ({ username: r.visitor, nick: r.nick || r.visitor, avatar: r.avatar || '', at: r.at }));
            return Response.json({ visitors });
          } catch (e) {
            return Response.json({ visitors: [] });
          }
        }

        // 悔棋：弹出最后一步，用剩余 moves 重建棋盘
        if (path === '/api/online/undo' && method === 'POST') {
          const { roomId } = body;
          if (!roomId) return Response.json({ error: '请输入房间号' }, { status: 400 });
          const room = await env.DB.prepare('SELECT * FROM online_rooms WHERE room_id = ?').bind(roomId).first();
          if (!room) return Response.json({ error: '房间不存在' }, { status: 404 });
          if (user.username !== room.host && user.username !== room.guest) return Response.json({ error: '你不在这个房间' }, { status: 403 });
          if (room.status !== 'playing') return Response.json({ error: '对战未在进行' }, { status: 400 });
          let moves = [];
          try { moves = JSON.parse(room.moves || '[]'); } catch (e) {}
          if (!moves.length) return Response.json({ error: '没有可悔的棋' }, { status: 400 });
          const last = moves.pop();
          const board = [];
          for (const m of moves) {
            board[m.r] = board[m.r] || [];
            board[m.r][m.c] = m.color;
          }
          await env.DB.prepare(
            'UPDATE online_rooms SET board = ?, moves = ?, turn = ?, winner = ?, updated_at = ? WHERE room_id = ?'
          ).bind(JSON.stringify(board), JSON.stringify(moves), last.color, '', Date.now(), roomId).run();
          return Response.json({ ok: true });
        }

        // 认输：认输方判负，对方获胜
        if (path === '/api/online/resign' && method === 'POST') {
          const { roomId } = body;
          if (!roomId) return Response.json({ error: '请输入房间号' }, { status: 400 });
          const room = await env.DB.prepare('SELECT * FROM online_rooms WHERE room_id = ?').bind(roomId).first();
          if (!room) return Response.json({ error: '房间不存在' }, { status: 404 });
          if (user.username !== room.host && user.username !== room.guest) return Response.json({ error: '你不在这个房间' }, { status: 403 });
          if (room.status !== 'playing') return Response.json({ error: '对战未在进行' }, { status: 400 });
          const winner = user.username === room.host ? 'white' : 'black';
          await env.DB.prepare(
            'UPDATE online_rooms SET status = ?, winner = ?, updated_at = ? WHERE room_id = ?'
          ).bind('finished', winner, Date.now(), roomId).run();
          return Response.json({ ok: true, winner });
        }

        // 房间聊天：发送（仅参与者，trim 后最多 200 字）
        if (path === '/api/online/chat' && method === 'POST') {
          const { roomId, text } = body;
          if (!roomId) return Response.json({ error: '请输入房间号' }, { status: 400 });
          const room = await env.DB.prepare('SELECT * FROM online_rooms WHERE room_id = ?').bind(roomId).first();
          if (!room) return Response.json({ error: '房间不存在' }, { status: 404 });
          if (user.username !== room.host && user.username !== room.guest) return Response.json({ error: '你不在这个房间' }, { status: 403 });
          const msg = String(text || '').trim().slice(0, 200);
          if (msg) {
            try {
              await env.DB.prepare('INSERT INTO online_chat (room_id, sender, text, at) VALUES (?, ?, ?, ?)')
                .bind(roomId, user.username, msg, Date.now()).run();
            } catch (e) {
              return Response.json({ error: '聊天表未创建，请先在 D1 执行建表 SQL' }, { status: 500 });
            }
          }
          return Response.json({ ok: true });
        }

        // 房间聊天：取最近 30 条（按时间升序返回）
        if (path === '/api/online/chat' && method === 'GET') {
          const roomId = url.searchParams.get('room');
          try {
            const rows = await env.DB.prepare(
              'SELECT sender, text, at FROM online_chat WHERE room_id = ? ORDER BY at DESC LIMIT 30'
            ).bind(roomId).all();
            return Response.json({ messages: rows.results.reverse() });
          } catch (e) {
            return Response.json({ messages: [] });
          }
        }

        // ===== Ultra：好友 / 私信 / 全站动态 =====
        // 添加好友（canonical：a=min b=max，重复添加忽略）
        if (path === '/api/friends' && method === 'POST') {
          const { username } = body;
          if (!username) return Response.json({ error: '请输入用户名' }, { status: 400 });
          if (username === user.username) return Response.json({ error: '不能加自己为好友' }, { status: 400 });
          const target = await env.DB.prepare('SELECT username FROM users WHERE username = ?').bind(username).first();
          if (!target) return Response.json({ error: '用户不存在' }, { status: 404 });
          const a = user.username < username ? user.username : username;
          const b = user.username < username ? username : user.username;
          try {
            await env.DB.prepare('INSERT OR IGNORE INTO friends (a, b, at) VALUES (?, ?, ?)')
              .bind(a, b, Date.now()).run();
          } catch (e) {
            return Response.json({ error: '好友表未创建，请先在 D1 执行建表 SQL' }, { status: 500 });
          }
          return Response.json({ ok: true });
        }

        // 我的好友列表
        if (path === '/api/friends' && method === 'GET') {
          try {
            const rows = await env.DB.prepare(
              'SELECT u.username, u.nick, u.avatar FROM friends f JOIN users u ON u.username = CASE WHEN f.a = ? THEN f.b ELSE f.a END WHERE f.a = ? OR f.b = ?'
            ).bind(user.username, user.username, user.username).all();
            return Response.json({ friends: rows.results });
          } catch (e) {
            return Response.json({ friends: [] });
          }
        }

        // 删除好友（按 canonical 对删）
        if (path === '/api/friends/remove' && method === 'POST') {
          const { username } = body;
          if (!username) return Response.json({ error: '请输入用户名' }, { status: 400 });
          const a = user.username < username ? user.username : username;
          const b = user.username < username ? username : user.username;
          try {
            await env.DB.prepare('DELETE FROM friends WHERE a = ? AND b = ?').bind(a, b).run();
          } catch (e) {
            return Response.json({ error: '好友表未创建，请先在 D1 执行建表 SQL' }, { status: 500 });
          }
          return Response.json({ ok: true });
        }

        // 发送私信（trim 后最多 500 字，非空才存）
        if (path === '/api/dm' && method === 'POST') {
          const { to, text } = body;
          const msg = String(text || '').trim().slice(0, 500);
          if (!to || !msg) return Response.json({ error: '参数不对' }, { status: 400 });
          try {
            await env.DB.prepare('INSERT INTO dm (sender, receiver, text, at) VALUES (?, ?, ?, ?)')
              .bind(user.username, to, msg, Date.now()).run();
          } catch (e) {
            return Response.json({ error: '私信表未创建，请先在 D1 执行建表 SQL' }, { status: 500 });
          }
          return Response.json({ ok: true });
        }

        // 与某人的私信记录（最近 50 条，按时间升序返回）
        if (path === '/api/dm' && method === 'GET') {
          const withUser = url.searchParams.get('with');
          try {
            const rows = await env.DB.prepare(
              'SELECT sender, text, at FROM dm WHERE (sender = ? AND receiver = ?) OR (sender = ? AND receiver = ?) ORDER BY at DESC LIMIT 50'
            ).bind(user.username, withUser, withUser, user.username).all();
            return Response.json({ messages: rows.results.reverse() });
          } catch (e) {
            return Response.json({ messages: [] });
          }
        }

        // 全站动态（最近 30 条，按时间倒序）
        if (path === '/api/activity' && method === 'GET') {
          try {
            const rows = await env.DB.prepare(
              'SELECT a.username, u.nick, u.avatar, a.kind, a.detail, a.at FROM activity a LEFT JOIN users u ON u.username = a.username ORDER BY a.at DESC LIMIT 30'
            ).all();
            const feed = rows.results.map(r => ({ username: r.username, nick: r.nick || r.username, avatar: r.avatar || '', kind: r.kind, detail: r.detail, at: r.at }));
            return Response.json({ feed });
          } catch (e) {
            return Response.json({ feed: [] });
          }
        }

        if (path === '/api/logout' && method === 'POST') {
          const h = request.headers.get('Authorization') || '';
          const token = h.startsWith('Bearer ') ? h.slice(7) : null;
          if (token) await env.DB.prepare('DELETE FROM tokens WHERE token = ?').bind(token).run();
          return Response.json({ ok: true });
        }

        return Response.json({ error: '接口不存在' }, { status: 404 });
      } catch (e) {
        return Response.json({ error: '服务器错误: ' + e.message }, { status: 500 });
      }
    }

    return env.ASSETS.fetch(request);
  }
};

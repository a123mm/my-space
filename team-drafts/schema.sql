-- nnmm Pro Max：访客足迹 + 房间聊天 + 胜者列（在 D1 控制台执行）
CREATE TABLE IF NOT EXISTS visits_log (id INTEGER PRIMARY KEY AUTOINCREMENT, visitor TEXT NOT NULL, owner TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS online_chat (id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL, sender TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
-- 若 winner 列已存在，此句会报 duplicate column name，可忽略
ALTER TABLE online_rooms ADD COLUMN winner TEXT DEFAULT '';

# Shaxmat Mini App (Telegram)
## Ishga tushirish
1. **Neon.tech**: loyiha oching → `DATABASE_URL` ni oling (jadvallar avtomatik yaratiladi).
2. **@BotFather**: bot yarating → `/newapp` bilan Mini App qo'shing (URL = Render manzili). Short name `app` bo'lsa `BOT_LINK=https://t.me/BOT/app`.
3. **Render** (Web Service, Build: `npm install`, Start: `npm start`). Muhit o'zgaruvchilari: `.env.example` ga qarang.
4. Majburiy obuna: botni kanalga admin qiling (so'rovli kanalda "Foydalanuvchilarni qo'shish" huquqi bilan).
5. Render bepul tarifida server uxlaydi: UptimeRobot bilan `https://SAYT/health` ni har 5 daqiqada ping qiling.
## Qoidalar
- Online o'yin: 15 daqiqa, Elo reyting. Do'st bilan va bot bilan o'yin reytingga ta'sir qilmaydi.
- Bot: Stockfish (brauzerda). Tahlil: Stockfish, 3 Stars (bir o'yin uchun bir marta).
- Uzilgan o'yinchi 45 soniya ichida qaytsa o'yin davom etadi.

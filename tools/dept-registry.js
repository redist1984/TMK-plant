#!/usr/bin/env node
'use strict';
/*
 * Реестр отделений: scheme/departments.json собирается по файлам scheme/dept-*.json.
 *
 *   node tools/dept-registry.js
 *
 * Нужен, чтобы меню полного экрана и кнопки в полосе не были захардкожены:
 * добавили отделение — пересобрали реестр, оно появилось в меню.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'scheme');
const TITLES = {
  '121': 'Склад серы и подача сырья',
  '111': 'Плавление и фильтрация серы',
  '112': 'Сжигание серы и конверсия',
  '113': 'Сушка воздуха и абсорбция',
  '114': 'Тепло и деаэрация',
  '115': 'Турбина и выработка энергии',
  '123': 'Склад серной кислоты',
  '131': 'Водоочистная станция',
  '132': 'Станция обессоливания воды',
  '133': 'Оборотная вода (сернокислотная)',
  '134': 'Оборотная вода (электростанция)',
  '135': 'Пусковой котёл',
  '136': 'Компрессорная',
};

const files = fs.readdirSync(DIR).filter((f) => /^dept-[A-Za-z0-9]+\.json$/.test(f))
  .sort((a, b) => (a === 'dept-all.json' ? -1 : b === 'dept-all.json' ? 1 : a.localeCompare(b)));
const departments = files.map((f) => {
  const code = f.slice(5, -5);
  const d = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
  return {
    code,
    title: d.title || TITLES[code] || 'Отделение ' + code,
    file: 'scheme/' + f,
    status: d.status || 'draft',
  };
});

fs.writeFileSync(path.join(DIR, 'departments.json'),
  JSON.stringify({ departments }, null, 1) + '\n', 'utf8');
console.log('отделения:', departments.map((d) => d.code + (d.status === 'ready' ? '' : ' (draft)')).join(', '));

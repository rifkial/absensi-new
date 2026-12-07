'use strict';

const { encodeBody, fkNow } = require('./codec');

/** Perintah yang dipakai server ini. */
const COMMANDS = {
  GET_LOG_DATA: 'GET_LOG_DATA',
  GET_USER_ID_LIST: 'GET_USER_ID_LIST',
  GET_USER_INFO: 'GET_USER_INFO',
  SET_TIME: 'SET_TIME',
  SET_COMMAND: 'SET_COMMAND',
  // Perintah manajemen user (dukungan tergantung firmware/seri).
  SET_USER_INFO: 'SET_USER_INFO',
  DELETE_USER: 'DELETE_USER',
  DELETE_USERINFO: 'DELETE_USERINFO',
};

/** Body perintah = cmd_param FkWeb (JSON + NUL, atau kosong). */
function buildParam(payload) {
  return payload === undefined || payload === null ? Buffer.alloc(0) : encodeBody(payload);
}

function setTimeParam() {
  return encodeBody({ time: fkNow() });
}

function getUserInfoParam(userId) {
  return encodeBody({ user_id: String(userId) });
}

function enrollParam(userId, backupNumber = 0) {
  return encodeBody({
    cmd: 'enter_enroll',
    param: { user_id: String(userId), backup_number: Number(backupNumber) || 0 },
  });
}

/**
 * Payload set user FkWeb.
 * Field yang dikirim dibuat konservatif (umum di mesin Fingerspot/Revo).
 * Mesin yang tidak mendukung field tertentu biasanya mengabaikannya.
 * Beberapa firmware memakai nama field berbeda, jadi kirim alias umum.
 */
function setUserParam({ pin, name, privilege = 0, password = '', card = '', enabled = 1 } = {}) {
  const pinStr = String(pin ?? '').trim();
  const nameStr = String(name ?? '').trim();
  const cardStr = String(card ?? '');
  const priv = Number(privilege) || 0;
  const pwd = String(password ?? '');
  const en = Number(enabled) ? 1 : 0;
  return encodeBody({
    user_id: pinStr,
    pin: pinStr,
    name: nameStr,
    user_name: nameStr,
    privilege: priv,
    password: pwd,
    card: cardStr,
    cardno: cardStr,
    enabled: en,
  });
}

function deleteUserParam({ pin } = {}) {
  return encodeBody({
    user_id: String(pin ?? '').trim(),
  });
}

module.exports = {
  COMMANDS,
  buildParam,
  setTimeParam,
  getUserInfoParam,
  enrollParam,
  setUserParam,
  deleteUserParam,
};

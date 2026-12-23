'use strict';
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
module.exports = function crearGestor(secret) {
  const IDLE = 15 * 60 * 1000;
  const ABS = 8 * 60 * 60 * 1000;
  const registros = new Map();
  function verificar(token) {
    const p = jwt.verify(token, secret, {algorithms:['HS256']});
    const s = registros.get(p.jti);
    const ahora = Date.now();
    if (!s || s.id !== p.id || ahora >= s.fin || ahora - s.actividad >= IDLE) {
      if (p.jti) registros.delete(p.jti);
      throw new Error('Sesion vencida');
    }
    return p;
  }
  function estado(token) {
    const p = verificar(token); const s = registros.get(p.jti);
    return {expiraEn:Math.min(s.fin,s.actividad+IDLE), inactividadMs:IDLE};
  }
  const limpieza = setInterval(() => {
    const ahora = Date.now();
    for (const [id,s] of registros) {
      if (ahora >= s.fin || ahora-s.actividad >= IDLE) registros.delete(id);
    }
  },60000);
  limpieza.unref();
  return {
    verificar, estado,
    crear(user) {
      const ahora=Date.now(); const jti=crypto.randomUUID();
      const token=jwt.sign({id:user.id,usuario:user.usuario,jti},secret,
        {algorithm:'HS256',expiresIn:'8h'});
      registros.set(jti,{id:user.id,actividad:ahora,fin:ahora+ABS});
      return token;
    },
    actividad(token) {
      const p=verificar(token);
      registros.get(p.jti).actividad=Date.now();
      return estado(token);
    },
    revocar(token) {
      try { const p=jwt.verify(token,secret,{algorithms:['HS256']}); registros.delete(p.jti); }
      catch {}
    }
  };
};

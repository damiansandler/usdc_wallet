# DECISIONS (build Add funds)

- Ruling: el `paymentId` llega por el iframe de Coinflow y el servidor lo verifica contra la API de Coinflow (monto, cliente y que no esté usado por otra compra) — sin webhooks en desarrollo local no hay otra forma de conocerlo — costo si está mal: una compra queda en `created` hasta que llegue el webhook.
- Ruling: la "tarea periódica" de reconciliación corre al consultar compras (GET de compras y actividad), no como cron aparte — Railway no tiene cron en el mismo servicio y el criterio 17 pide llegar al estado final "al consultarla" — costo si está mal: una compra abandonada por el usuario no avanza hasta que alguien la consulte.
- Ruling: las compras `created` no cuentan para el tope de 24 h (como dice la spec), así que alguien podría abrir dos links a la vez y pagar ambos por encima del tope — es sandbox — costo si está mal: se puede superar el tope una vez por usuario con pagos simultáneos.
- Ruling: el link de pago vence a los 30 minutos (`expiresIn`) y solo ofrece tarjeta (`allowedPaymentMethods: ["card"]`) — la spec es solo tarjeta — costo si está mal: ninguno.

-- La app pasa a estar solo en inglés: el titular que devolvía el simulador de Bre-B
-- ("Titular Simulado") se muestra en la actividad. Se reemplaza en los retiros ya guardados.
UPDATE withdrawals
SET data = jsonb_set(
      jsonb_set(
        jsonb_set(data, '{holderName}', '"Simulated Holder"'),
        '{recipient,firstName}', '"Simulated"'),
      '{recipient,lastName}', '"Holder"')
WHERE data->>'holderName' = 'Titular Simulado';

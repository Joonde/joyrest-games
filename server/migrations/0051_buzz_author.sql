-- Подпись нажатия сохраняется на момент ответа, в том числе при переназначении физической кнопки.
alter table answers add column if not exists buzz_author text;

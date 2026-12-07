
(() => {
  'use strict';

  const TIMES = ['10:00', '14:00', '18:00'];
  const TZ = 'Asia/Irkutsk';
  const $ = (selector, root = document) => root.querySelector(selector);
  const pad = value => String(value).padStart(2, '0');
  const isoDate = (year, month, day) => `${year}-${pad(month + 1)}-${pad(day)}`;
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));

  if (!window.supabase || !window.SUPABASE_URL || !window.SUPABASE_ANON_KEY) {
    console.error('Календарь записи: не найдены настройки Supabase.');
    return;
  }

  const db = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);
  const form = $('#bookingForm');
  if (!form) return;

  const isTraining = Boolean($('#training', form));
  const dateAnchor = isTraining ? $('#training', form)?.closest('.field') : $('#format', form)?.closest('.form-group');
  if (!dateAnchor) return;

  const field = document.createElement('div');
  field.className = 'bc-field ' + (isTraining ? 'field full' : 'form-group');
  field.innerHTML = `
    <label for="bcDateTimeButton">Дата и время</label>
    <button type="button" class="bc-trigger" id="bcDateTimeButton" aria-haspopup="dialog" aria-expanded="false">
      <span class="bc-trigger-main"><span class="bc-trigger-icon" aria-hidden="true">♡</span><span class="bc-trigger-copy"><span class="bc-trigger-title">Выбрать дату и время</span><span class="bc-trigger-value">Время указано по Иркутску</span></span></span>
      <span class="bc-trigger-arrow" aria-hidden="true">›</span>
    </button>
    <input class="bc-hidden" type="hidden" name="booking_date" id="bcBookingDate">
    <input class="bc-hidden" type="hidden" name="booking_time" id="bcBookingTime">
  `;
  dateAnchor.insertAdjacentElement('afterend', field);

  const status = $('#formStatus', form) || (() => {
    const node = document.createElement('p');
    node.className = 'bc-status';
    node.id = 'bookingStatus';
    const submit = $('button[type="submit"]', form);
    submit?.insertAdjacentElement('afterend', node);
    return node;
  })();
  status.classList.add('bc-status');
  const trigger = $('#bcDateTimeButton', field);
  const dateInput = $('#bcBookingDate', field);
  const timeInput = $('#bcBookingTime', field);
  const triggerTitle = $('.bc-trigger-title', field);
  const triggerValue = $('.bc-trigger-value', field);

  const modal = document.createElement('div');
  modal.className = 'bc-modal';
  modal.innerHTML = `
    <section class="bc-dialog" role="dialog" aria-modal="true" aria-labelledby="bcDialogTitle">
      <div class="bc-topline"><div><div class="bc-eyebrow">МЕСТО БЫТЬ · ЗАПИСЬ</div><h2 class="bc-heading" id="bcDialogTitle">Выберите дату</h2></div><button type="button" class="bc-close" aria-label="Закрыть">×</button></div>
      <p class="bc-step-note">Все даты и время указаны по Иркутску</p>
      <div class="bc-calendar-step">
        <div class="bc-monthbar"><div class="bc-month-title"></div><div class="bc-month-actions"><button type="button" class="bc-month-btn bc-prev" aria-label="Предыдущий месяц">‹</button><button type="button" class="bc-month-btn bc-next" aria-label="Следующий месяц">›</button></div></div>
        <div class="bc-weekdays"><span>ПН</span><span>ВТ</span><span>СР</span><span>ЧТ</span><span>ПТ</span><span>СБ</span><span>ВС</span></div>
        <div class="bc-days"></div>
        <p class="bc-calendar-hint">Серые даты недоступны, если все три времени уже заняты</p>
      </div>
      <div class="bc-time-step" hidden><div class="bc-time-date"></div><div class="bc-time-wheel"></div></div>
      <div class="bc-actions"><button type="button" class="bc-action bc-back" hidden>Назад</button><button type="button" class="bc-action primary bc-next-step" disabled>Дальше</button><button type="button" class="bc-action primary bc-done" hidden disabled>Готово</button></div>
    </section>`;
  document.body.appendChild(modal);

  const dialogTitle = $('#bcDialogTitle', modal);
  const monthTitle = $('.bc-month-title', modal);
  const daysBox = $('.bc-days', modal);
  const calendarStep = $('.bc-calendar-step', modal);
  const timeStep = $('.bc-time-step', modal);
  const timeDate = $('.bc-time-date', modal);
  const timeWheel = $('.bc-time-wheel', modal);
  const nextButton = $('.bc-next-step', modal);
  const backButton = $('.bc-back', modal);
  const doneButton = $('.bc-done', modal);
  const monthNames = ['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];

  let viewYear, viewMonth, selectedDate = '', selectedTime = '';
  let busyCache = new Map();
  let loadingMonth = false;
  let availabilityError = false;

  function irkutskToday() {
    const parts = new Intl.DateTimeFormat('en-CA', {timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
    const part = type => parts.find(item => item.type === type)?.value;
    return `${part('year')}-${part('month')}-${part('day')}`;
  }

  function irkutskTimeNow() {
    return new Intl.DateTimeFormat('en-GB', {timeZone:TZ,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
  }

  function formatDate(dateString) {
    const [y,m,d] = dateString.split('-').map(Number);
    return new Intl.DateTimeFormat('ru-RU', {timeZone:TZ,day:'numeric',month:'long',year:'numeric'}).format(new Date(Date.UTC(y,m-1,d,12)));
  }

  function monthRange() {
    return {start:isoDate(viewYear,viewMonth,1), end:isoDate(viewYear,viewMonth,new Date(Date.UTC(viewYear,viewMonth+1,0)).getUTCDate())};
  }

  async function loadBusy(force = false) {
    const {start,end} = monthRange();
    const key = `${start}_${end}`;
    if (!force && busyCache.has(key)) return busyCache.get(key);
    loadingMonth = true;
    renderLoading();
    const {data,error} = await db.rpc('get_shared_busy_slots', {p_start_date:start,p_end_date:end});
    loadingMonth = false;
    if (error) {
      availabilityError = true;
      status.textContent = 'Не удалось загрузить свободное время. Проверьте настройку календаря в Supabase.';
      console.error('get_shared_busy_slots:', error);
      busyCache.set(key, new Map());
      renderCalendar();
      return new Map();
    }
    availabilityError = false;
    const map = new Map();
    (data || []).forEach(row => {
      const day = String(row.booking_date).slice(0,10);
      const time = String(row.slot_time).slice(0,5);
      if (!map.has(day)) map.set(day,new Set());
      map.get(day).add(time);
    });
    busyCache.set(key,map);
    renderCalendar();
    return map;
  }

  function renderLoading() {
    monthTitle.textContent = `${monthNames[viewMonth]} ${viewYear}`;
    daysBox.innerHTML = '<div class="bc-loading" style="grid-column:1/-1">Загружаем свободные даты…</div>';
  }

  function renderCalendar() {
    monthTitle.textContent = `${monthNames[viewMonth]} ${viewYear}`;
    const firstWeekday = (new Date(Date.UTC(viewYear,viewMonth,1)).getUTCDay()+6)%7;
    const daysInMonth = new Date(Date.UTC(viewYear,viewMonth+1,0)).getUTCDate();
    const today = irkutskToday();
    const {start,end} = monthRange();
    const busy = busyCache.get(`${start}_${end}`) || new Map();
    let html = '';
    for (let i=0;i<firstWeekday;i++) html += '<button type="button" class="bc-day is-empty" tabindex="-1" aria-hidden="true"></button>';
    for (let day=1;day<=daysInMonth;day++) {
      const date = isoDate(viewYear,viewMonth,day);
      const used = busy.get(date) || new Set();
      const nowTime = irkutskTimeNow();
      const allBusy = TIMES.every(time=>used.has(time) || (date===today && time<=nowTime));
      const disabled = availabilityError || date < today || allBusy;
      const classes = ['bc-day',date===today?'is-today':'',date===selectedDate?'is-selected':'',used.size?'has-busy':''].filter(Boolean).join(' ');
      html += `<button type="button" class="${classes}" data-date="${date}" ${disabled?'disabled':''} aria-label="${day}${allBusy?', все времена заняты':''}">${day}</button>`;
    }
    daysBox.innerHTML = html;
    daysBox.querySelectorAll('[data-date]').forEach(button=>button.addEventListener('click',()=>{
      selectedDate = button.dataset.date;
      selectedTime = '';
      renderCalendar();
      nextButton.disabled = false;
    }));
    nextButton.disabled = availabilityError || !selectedDate || selectedDate < today || selectedDate.slice(0,7)!==`${viewYear}-${pad(viewMonth+1)}`;
  }

  function renderTimes() {
    timeDate.textContent = formatDate(selectedDate);
    const busy = busyCache.get(`${monthRange().start}_${monthRange().end}`) || new Map();
    const used = busy.get(selectedDate) || new Set();
    const nowTime = irkutskTimeNow();
    timeWheel.innerHTML = TIMES.map(time=>{
      const past = selectedDate===irkutskToday() && time<=nowTime;
      const unavailable = used.has(time) || past;
      const selected = selectedTime===time;
      return `<button type="button" class="bc-time-option ${selected?'is-selected':''}" data-time="${time}" ${unavailable?'disabled':''}><span><span class="bc-time-value">${time}</span><span class="bc-time-sub">Встреча · 3 часа</span></span><span class="bc-time-state">${used.has(time)?'Занято':past?'Время прошло':selected?'Выбрано':'Свободно'}</span></button>`;
    }).join('');
    timeWheel.querySelectorAll('[data-time]').forEach(button=>button.addEventListener('click',()=>{
      selectedTime=button.dataset.time;
      renderTimes();
      doneButton.disabled=false;
      timeWheel.querySelector(`[data-time="${selectedTime}"]`)?.scrollIntoView({block:'nearest',behavior:'smooth'});
    }));
    doneButton.disabled = !selectedTime;
  }

  function showCalendar() {
    const today = irkutskToday();
    const parts = (dateInput.value || today).split('-').map(Number);
    viewYear = parts[0]; viewMonth = parts[1]-1;
    selectedDate = dateInput.value || '';
    selectedTime = timeInput.value || '';
    calendarStep.hidden = false; timeStep.hidden = true;
    backButton.hidden = true; nextButton.hidden = false; doneButton.hidden = true;
    dialogTitle.textContent = 'Выберите дату';
    trigger.setAttribute('aria-expanded','true');
    modal.classList.add('is-open');
    document.body.style.overflow='hidden';
    loadBusy().then(()=>renderCalendar());
  }

  function closeModal() {
    modal.classList.remove('is-open');
    document.body.style.overflow='';
    trigger.setAttribute('aria-expanded','false');
  }

  function showTimeStep() {
    const [year,month] = selectedDate.split('-').map(Number);
    viewYear=year; viewMonth=month-1;
    calendarStep.hidden=true; timeStep.hidden=false;
    backButton.hidden=false; nextButton.hidden=true; doneButton.hidden=false;
    dialogTitle.textContent='Выберите время';
    renderTimes();
  }

  function commitSelection() {
    if (!selectedDate || !selectedTime) return;
    dateInput.value=selectedDate;
    timeInput.value=selectedTime;
    triggerTitle.textContent=formatDate(selectedDate);
    triggerValue.textContent=`${selectedTime} · Иркутское время`;
    status.textContent='';
    closeModal();
  }

  trigger.addEventListener('click',showCalendar);
  $('.bc-close',modal).addEventListener('click',closeModal);
  modal.addEventListener('click',event=>{if(event.target===modal)closeModal();});
  $('.bc-prev',modal).addEventListener('click',async()=>{
    viewMonth--; if(viewMonth<0){viewMonth=11;viewYear--;} await loadBusy(); renderCalendar();
  });
  $('.bc-next',modal).addEventListener('click',async()=>{
    viewMonth++; if(viewMonth>11){viewMonth=0;viewYear++;} await loadBusy(); renderCalendar();
  });
  nextButton.addEventListener('click',()=>{if(selectedDate)showTimeStep();});
  backButton.addEventListener('click',()=>{calendarStep.hidden=false;timeStep.hidden=true;backButton.hidden=true;nextButton.hidden=false;doneButton.hidden=true;dialogTitle.textContent='Выберите дату';renderCalendar();});
  doneButton.addEventListener('click',commitSelection);
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&modal.classList.contains('is-open'))closeModal();});

  function formDetails(data) {
    if (isTraining) {
      const select = $('#training',form);
      const selectedOption = select?.selectedOptions?.[0];
      return {
        training_slug:data.get('training') || '',
        training_title:selectedOption?.textContent?.trim() || '',
        comment:data.get('comment') || ''
      };
    }
    return {format:data.get('format') || '', message:data.get('message') || ''};
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!form.reportValidity()) return;
    if (!dateInput.value || !timeInput.value) {
      status.textContent='Сначала выберите дату и свободное время.';
      showCalendar();
      return;
    }
    const data = new FormData(form);
    const name = String(data.get('name') || '').trim();
    const phone = String(data.get('phone') || '').trim();
    const email = String(data.get('email') || '').trim() || null;
    if (!name || !phone) {
      status.textContent='Заполните имя и контактный телефон.';
      return;
    }
    const submit = $('button[type="submit"]',form);
    if (submit) submit.disabled=true;
    status.textContent='Проверяем время и отправляем заявку…';
    const {data:bookingId,error} = await db.rpc('book_shared_slot', {
      p_booking_date:dateInput.value,
      p_slot_time:timeInput.value,
      p_service_type:isTraining?'training':'consultation',
      p_name:name,
      p_phone:phone,
      p_email:email,
      p_details:formDetails(data)
    });
    if (submit) submit.disabled=false;
    if (error) {
      console.error('book_shared_slot:',error);
      if (error.code==='23505' || /занят|booked|duplicate/i.test(error.message || '')) {
        status.textContent='Это время только что заняли. Выберите другой свободный слот.';
        busyCache.clear();
        await loadBusy(true);
        dateInput.value=''; timeInput.value='';
        triggerTitle.textContent='Выбрать дату и время';
        triggerValue.textContent='Время указано по Иркутску';
        showCalendar();
      } else {
        status.textContent='Не удалось отправить заявку. Проверьте подключение календаря в Supabase.';
      }
      return;
    }

    // Уведомление отправляется только после успешного сохранения брони в shared_bookings.
    let notificationFailed = false;
    try {
      const service = isTraining ? 'Тренинг' : 'Консультация';

      const requestText = String(
        data.get(isTraining ? 'comment' : 'message') || ''
      ).trim();

      const notificationMessage = [
        `Новая запись: ${service}`,
        `Дата: ${dateInput.value}`,
        `Время: ${timeInput.value} (Иркутск)`,
        `Кратко о вашем запросе: ${requestText || '—'}`
      ].join('\n');

      const { error: notifyError } = await db.functions.invoke('telegram-notify', {
        body: {
          name,
          phone,
          message: notificationMessage
        }
      });

      notificationFailed = Boolean(notifyError);
      if (notifyError) console.error('telegram-notify:', notifyError);
    } catch (notifyError) {
      notificationFailed = true;
      console.error('telegram-notify:', notifyError);
    }

    form.reset();
    dateInput.value=''; timeInput.value='';
    triggerTitle.textContent='Выбрать дату и время';
    triggerValue.textContent='Время указано по Иркутску';
    busyCache.clear();

    status.textContent = notificationFailed
      ? 'Время успешно забронировано, но уведомление администратору не отправилось.'
      : 'Заявка отправлена, выбранное время забронировано. Спасибо!';

    if (bookingId) console.info('Booking created:',bookingId);
  }, true);

  window.addEventListener('focus',()=>{if(modal.classList.contains('is-open')){busyCache.clear();loadBusy(true);}});
})();

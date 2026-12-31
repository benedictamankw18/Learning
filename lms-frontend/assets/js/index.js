document.addEventListener('DOMContentLoaded', function () {
            const submit = document.getElementById('SendEmail');
            if (!submit) return;

            function getApiBases() {
                const bases = [];
                const add = (value) => {
                    const normalized = String(value || '').trim().replace(/\/+$/, '');
                    if (!normalized || normalized.toLowerCase() === 'auto') return;
                    if (!bases.includes(normalized)) bases.push(normalized);
                };
                const configured = String((window.ENV_CONFIG && window.ENV_CONFIG.API_BASE_URL) || '').trim();
                configured.split(',').forEach(add);
                if (window.location && window.location.hostname) {
                    const protocol = window.location.protocol === 'https:' ? 'https:' : 'http:';
                    add(`${protocol}//${window.location.hostname}:8081`);
                }
                bases.push('');
                return bases;
            }

            submit.addEventListener('click', async (e) => {
                e.preventDefault();

                const name = document.getElementById('contactName')?.value || '';
                const email = document.getElementById('contactEmail')?.value || '';
                const phone = document.getElementById('contactPhone')?.value || '';
                const subject = document.getElementById('contactSubject')?.value || '';
                const message = document.getElementById('contactMessage')?.value || '';
                const alertBox = document.getElementById('contactFormMessage');

                if (!alertBox) return;

                if (!name || !email || !subject || !message) {
                    alertBox.textContent = 'Please fill in all required fields.';
                    alertBox.style.display = 'block';
                    alertBox.style.color = 'red';
                    return;
                }

                try {
                    let res = null;
                    let json = {};
                    for (const base of getApiBases()) {
                        const url = base ? `${base}/api/contact` : '/api/contact';
                        try {
                            res = await fetch(url, {
                                method: 'POST',
                                credentials: 'include',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ name, email, phone, subject, message })
                            });
                            json = await res.json().catch(() => ({}));
                            if (res) break;
                        } catch (_) {
                            res = null;
                        }
                    }
                    if (!res) throw new Error('Network error');

                    if (res.ok && json.success) {
                        alertBox.textContent = 'Your message has been sent successfully!';
                        alertBox.style.display = 'block';
                        alertBox.style.color = 'green';
                        document.getElementById('contactForm')?.reset();
                    } else {
                        alertBox.textContent = json.message || 'An error occurred while sending your message.';
                        alertBox.style.display = 'block';
                        alertBox.style.color = 'red';
                    }
                } catch (err) {
                    alertBox.textContent = 'Network error. Please try again later.';
                    alertBox.style.display = 'block';
                    alertBox.style.color = 'red';
                }
            });
        });
/**
 * Australian Phone Number Normalization Utilities
 */

/**
 * Remove all non-digit characters from a string
 */
function onlyDigits(str: string): string {
	return (str || '').replace(/\D+/g, '');
}

/**
 * Normalize an Australian mobile phone number to 04xx format
 * Handles formats: 04xx, +614xx, 614xx, 4xx
 * Returns null if not a valid mobile format
 */
export function normalizeAustralianMobile(phone: string | undefined | null): string | null {
	if (!phone) return null;

	const digits = onlyDigits(phone);

	// Already in 04xx format (10 digits starting with 04)
	if (/^04\d{8}$/.test(digits)) {
		return digits;
	}

	// International format: +614xx or 614xx (11-12 digits)
	if (/^(?:61)?4\d{8}$/.test(digits)) {
		return '0' + digits.slice(-9);
	}

	// Just the 9 digits without leading 0 (4xx xxx xxx)
	if (/^4\d{8}$/.test(digits)) {
		return '0' + digits;
	}

	return null;
}

/**
 * Normalize an Australian landline phone number
 * Handles formats: 0x xxxx xxxx, +61x xxxx xxxx, 8 digit local
 * Returns null if not a valid landline format
 */
export function normalizeAustralianLandline(phone: string | undefined | null): string | null {
	if (!phone) return null;

	const digits = onlyDigits(phone);

	// Full Australian landline: 0[2378] followed by 8 digits
	if (/^0[2378]\d{8}$/.test(digits)) {
		return digits;
	}

	// International format: 61[2378] followed by 8 digits
	if (/^61[2378]\d{8}$/.test(digits)) {
		return '0' + digits.slice(2);
	}

	// Local 8-digit number (no area code)
	if (/^\d{8}$/.test(digits)) {
		return digits;
	}

	return null;
}

/**
 * Smart phone derivation - determines mobile and landline from two input fields
 * Prioritizes the correct field but will detect if values are swapped
 */
export function derivePhones(
	inputPhone: string | undefined | null,
	inputMobile: string | undefined | null,
): { mobile: string | null; phone: string | null } {
	// First try to normalize each from its expected field
	let mobile = normalizeAustralianMobile(inputMobile);
	let phone = normalizeAustralianLandline(inputPhone);

	// If mobile field is empty but phone field contains a mobile number
	if (!mobile) {
		mobile = normalizeAustralianMobile(inputPhone);
	}

	// If phone field is empty but mobile field contains a landline
	// Only do this if we didn't already get a mobile from it
	if (!phone && !mobile) {
		phone = normalizeAustralianLandline(inputMobile);
	}

	return { mobile, phone };
}

/**
 * Clean a number that is not a recognised Australian format (1300/1800/13xx,
 * overseas numbers, extensions) so it can still be stored. Keeps a leading +
 * and the digits. Returns null when there are too few or too many digits to
 * be a phone number.
 */
export function cleanOtherPhone(phone: string | undefined | null): string | null {
	if (!phone) return null;
	const trimmed = phone.trim();
	const digits = onlyDigits(trimmed);
	if (digits.length < 6 || digits.length > 15) return null;
	return (trimmed.startsWith('+') ? '+' : '') + digits;
}

/**
 * Key used to compare phone numbers regardless of how they were typed:
 * "+61 412 345 678", "0412 345 678" and "0412345678" all give "0412345678".
 */
export function phoneMatchKey(phone: string | undefined | null): string {
	const digits = onlyDigits(phone || '');
	if (!digits) return '';
	if (/^61[2-478]\d{8}$/.test(digits)) return '0' + digits.slice(2);
	if (/^[2-478]\d{8}$/.test(digits)) return '0' + digits;
	return digits;
}

export interface LiberalPhones {
	mobile: string | null;
	phone: string | null;
	warnings: string[];
}

/**
 * Like derivePhones, but never silently drops a number. Australian numbers are
 * normalised; anything else that looks like a phone number is kept as typed
 * (digits and leading +) and a warning is returned.
 */
export function derivePhonesLiberal(
	inputPhone: string | undefined | null,
	inputMobile: string | undefined | null,
): LiberalPhones {
	const warnings: string[] = [];
	let { mobile, phone } = derivePhones(inputPhone, inputMobile);

	const rawPhone = (inputPhone || '').trim();
	const rawMobile = (inputMobile || '').trim();

	const usedPhoneField =
		!rawPhone ||
		phone === normalizeAustralianLandline(rawPhone) && phone !== null ||
		mobile === normalizeAustralianMobile(rawPhone) && mobile !== null;
	const usedMobileField =
		!rawMobile ||
		mobile === normalizeAustralianMobile(rawMobile) && mobile !== null ||
		phone === normalizeAustralianLandline(rawMobile) && phone !== null;

	if (!usedMobileField) {
		const landline = normalizeAustralianLandline(rawMobile);
		const other = cleanOtherPhone(rawMobile);
		if (landline && !phone) {
			phone = landline;
		} else if (other && !mobile) {
			mobile = other;
			warnings.push(`Mobile "${rawMobile}" is not an Australian mobile format; stored as "${other}"`);
		} else if (other && !phone) {
			phone = other;
			warnings.push(`Mobile "${rawMobile}" is not an Australian mobile format; stored as phone "${other}"`);
		} else {
			warnings.push(`Mobile "${rawMobile}" is not a recognisable phone number and was ignored`);
		}
	}

	if (!usedPhoneField) {
		const secondMobile = normalizeAustralianMobile(rawPhone);
		const other = secondMobile ?? cleanOtherPhone(rawPhone);
		if (secondMobile && !phone) {
			// Two different mobiles supplied: keep the second one in the phone field.
			phone = secondMobile;
		} else if (other && !phone) {
			phone = other;
			if (!/^1[38]00\d{6}$|^13\d{4}$/.test(other)) {
				warnings.push(`Phone "${rawPhone}" is not an Australian format; stored as "${other}"`);
			}
		} else if (other && !mobile) {
			mobile = other;
			warnings.push(`Phone "${rawPhone}" stored in the mobile field as "${other}"`);
		} else if (!other) {
			warnings.push(`Phone "${rawPhone}" is not a recognisable phone number and was ignored`);
		}
	}

	return { mobile, phone, warnings };
}

/**
 * Format a phone number for display (with spaces)
 */
export function formatPhoneForDisplay(phone: string | null): string {
	if (!phone) return '';

	// Mobile: 04xx xxx xxx
	if (/^04\d{8}$/.test(phone)) {
		return `${phone.slice(0, 4)} ${phone.slice(4, 7)} ${phone.slice(7)}`;
	}

	// Landline: 0x xxxx xxxx
	if (/^0[2378]\d{8}$/.test(phone)) {
		return `${phone.slice(0, 2)} ${phone.slice(2, 6)} ${phone.slice(6)}`;
	}

	// 8-digit local: xxxx xxxx
	if (/^\d{8}$/.test(phone)) {
		return `${phone.slice(0, 4)} ${phone.slice(4)}`;
	}

	return phone;
}

/**
 * Check if a string looks like an Australian mobile number
 */
export function looksLikeMobile(phone: string | undefined | null): boolean {
	if (!phone) return false;
	const digits = onlyDigits(phone);
	return /^(?:0?4|61\s*4|\+61\s*4)/.test(phone) || /^(?:04|614|4)\d{8}$/.test(digits);
}

/**
 * Check if a string looks like an Australian landline number
 */
export function looksLikeLandline(phone: string | undefined | null): boolean {
	if (!phone) return false;
	const digits = onlyDigits(phone);
	return /^(?:0[2378]|61[2378])\d{8}$/.test(digits) || /^\d{8}$/.test(digits);
}

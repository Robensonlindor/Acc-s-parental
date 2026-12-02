package com.parentalcontrol.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ParentalPolicyUnitTest {

    @Test
    fun parseMinutes_parsesValidClockStrings() {
        assertEquals(0, ParentalPolicyManager.parseMinutes("00:00"))
        assertEquals(21 * 60 + 30, ParentalPolicyManager.parseMinutes("21:30"))
        assertEquals(null, ParentalPolicyManager.parseMinutes("25:00"))
        assertEquals(null, ParentalPolicyManager.parseMinutes("invalid"))
    }

    @Test
    fun isWithinTimeWindow_handlesOvernightBedtimeWraparound() {
        // 21:00 to 07:00
        assertTrue(ParentalPolicyManager.isWithinTimeWindow("21:00", "07:00", 22 * 60))
        assertTrue(ParentalPolicyManager.isWithinTimeWindow("21:00", "07:00", 2 * 60))
        assertFalse(ParentalPolicyManager.isWithinTimeWindow("21:00", "07:00", 12 * 60))
        assertFalse(ParentalPolicyManager.isWithinTimeWindow("21:00", "07:00", 7 * 60))
    }

    @Test
    fun shouldEnforceLock_triggersOnLimitOrExplicitLock() {
        assertTrue(
            ParentalPolicyManager.shouldEnforceLock(
                isExplicitlyLocked = true,
                usedTodayMinutes = 10,
                dailyLimitMinutes = 120,
                bedtimeEnabled = false,
                bedtimeStart = "21:00",
                bedtimeEnd = "07:00",
                currentMinuteOfDay = 12 * 60,
            )
        )
        assertTrue(
            ParentalPolicyManager.shouldEnforceLock(
                isExplicitlyLocked = false,
                usedTodayMinutes = 120,
                dailyLimitMinutes = 120,
                bedtimeEnabled = false,
                bedtimeStart = "21:00",
                bedtimeEnd = "07:00",
                currentMinuteOfDay = 14 * 60,
            )
        )
        assertFalse(
            ParentalPolicyManager.shouldEnforceLock(
                isExplicitlyLocked = false,
                usedTodayMinutes = 45,
                dailyLimitMinutes = 120,
                bedtimeEnabled = true,
                bedtimeStart = "21:00",
                bedtimeEnd = "07:00",
                currentMinuteOfDay = 14 * 60,
            )
        )
    }
}

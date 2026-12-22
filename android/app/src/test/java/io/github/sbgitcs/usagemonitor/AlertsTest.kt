package io.github.sbgitcs.usagemonitor

import android.app.Application
import io.github.sbgitcs.usagemonitor.alerts.Alerts
import io.github.sbgitcs.usagemonitor.alerts.planWindowKey
import io.github.sbgitcs.usagemonitor.data.InsightHistory
import io.github.sbgitcs.usagemonitor.data.Settings
import io.github.sbgitcs.usagemonitor.model.DesktopSnapshot
import io.github.sbgitcs.usagemonitor.model.PlanWindow
import io.github.sbgitcs.usagemonitor.model.Provider
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.time.ZoneId
import java.time.ZonedDateTime

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
class AlertsTest {
    private val app = RuntimeEnvironment.getApplication()
    private val settings = Settings(app)

    private fun window(used: Double, reset: Long?) = PlanWindow("weekly", "Weekly", used, reset, null, null)
    private fun provider(w: PlanWindow) = Provider("codex", "Codex", null, "ok", null, listOf(w), accountId = "account-1")
    private fun check(used: Double, reset: Long?) =
        Alerts.check(app, settings, DesktopSnapshot("", "PC", System.currentTimeMillis(), 80, listOf(provider(window(used, reset))), null, null), null)
    private fun events(): List<String> = InsightHistory.read(settings.insightsJson).optJSONArray("events").let { list ->
        (0 until (list?.length() ?: 0)).map { list!!.getJSONObject(it).getString("body") }
    }

    @Test fun aWindowWarnsOnceWhenItsResetTimeIsRepeatedWithJitter() {
        val reset = System.currentTimeMillis() + 3 * InsightHistory.DAY
        for (jitter in listOf(0L, 800L, -400L, 1000L)) check(85.0, reset + jitter)
        assertEquals(listOf("Weekly is 85% used"), events())
        check(100.0, reset + 300)
        check(100.0, reset)
        assertEquals("the limit is its own alert", listOf("Weekly is 85% used", "Weekly limit reached"), events())
        check(85.0, reset + 7 * InsightHistory.DAY)
        assertEquals("the next window warns again", 3, events().size)
    }

    @Test fun aWarningSavedByAnEarlierVersionIsNotRepeated() {
        val reset = System.currentTimeMillis() + InsightHistory.DAY
        settings.markFired("plan-warn|${planWindowKey(provider(window(85.0, reset)), window(85.0, reset))}")
        check(86.0, reset + 500)
        assertEquals(emptyList<String>(), events())
    }

    @Test fun aWindowWithoutAResetTimeStillWarnsOnce() {
        check(90.0, null)
        check(91.0, null)
        assertEquals(1, events().size)
    }

    @Test fun almostFullIsNotReportedAsFull() {
        check(99.7, System.currentTimeMillis() + InsightHistory.DAY)
        assertEquals(listOf("Weekly is 99% used"), events())
    }

    @Test fun aTimeOnAnotherDayCarriesItsDate() {
        val zone = ZoneId.of("Asia/Kolkata")
        val now = ZonedDateTime.of(2026, 12, 22, 12, 0, 0, 0, zone)
        val today = Alerts.clock(now.plusHours(3).toInstant().toEpochMilli(), now.toInstant().toEpochMilli(), zone)
        val friday = Alerts.clock(now.plusDays(3).plusHours(3).toInstant().toEpochMilli(), now.toInstant().toEpochMilli(), zone)
        assertTrue(friday, friday.endsWith(today) && friday.contains("25"))
        assertFalse(today, today.contains("22"))
    }
}

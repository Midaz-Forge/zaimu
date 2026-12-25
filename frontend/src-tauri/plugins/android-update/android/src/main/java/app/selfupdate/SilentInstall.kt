package app.selfupdate

import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import androidx.annotation.RequiresApi
import java.io.File
import java.io.IOException

/**
 * Installs an update without asking (Android 12+, once the user has allowed installs from this app). The installation
 * closes the app, so the verified APK is staged in an installer session and committed only after the app has been in the
 * background for a while. The session and the job outlive the process.
 */
internal object SilentInstall {
    private const val JOB = 0x5e1f
    private const val BACKGROUND_DELAY_MS = 5 * 60 * 1000L
    private const val NO_SESSION = -1

    @Volatile
    private var foreground = false

    private fun state(context: Context) = context.getSharedPreferences("selfupdate", Context.MODE_PRIVATE)

    private fun scheduler(context: Context) = context.getSystemService(JobScheduler::class.java)

    /** Android may still refuse a particular build (a policy, a maker's own rule): that one is offered in the app. */
    fun allowed(context: Context, versionCode: Long) =
        Build.VERSION.SDK_INT >= 31 && context.packageManager.canRequestPackageInstalls() &&
            state(context).getLong("refused", 0) != versionCode

    fun staged(context: Context, versionCode: Long): Boolean {
        val session = state(context).getInt("session", NO_SESSION)
        return state(context).getLong("staged", 0) == versionCode &&
            context.packageManager.packageInstaller.mySessions.any { it.sessionId == session }
    }

    @RequiresApi(31)
    fun stage(context: Context, apk: File, versionCode: Long) {
        val installer = context.packageManager.packageInstaller
        for (session in installer.mySessions) installer.abandonSession(session.sessionId)
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            setSize(apk.length())
        }
        val id = installer.createSession(params)
        try {
            installer.openSession(id).use { session ->
                session.openWrite("update.apk", 0, apk.length()).use { output ->
                    apk.inputStream().use { it.copyTo(output) }
                    session.fsync(output)
                }
            }
        } catch (error: Exception) {
            installer.abandonSession(id)
            throw IOException("Cannot stage the update", error)
        }
        state(context).edit().putInt("session", id).putLong("staged", versionCode).commit()
        if (!foreground) schedule(context)
    }

    fun entered(context: Context) {
        foreground = true
        scheduler(context).cancel(JOB)
    }

    fun left(context: Context) {
        foreground = false
        if (state(context).getInt("session", NO_SESSION) != NO_SESSION) schedule(context)
    }

    private fun schedule(context: Context) {
        val job = JobInfo.Builder(JOB, ComponentName(context, InstallJob::class.java))
            .setMinimumLatency(BACKGROUND_DELAY_MS)
            .build()
        scheduler(context).schedule(job)
    }

    fun commit(context: Context) {
        val id = state(context).getInt("session", NO_SESSION)
        if (foreground || id == NO_SESSION) return
        // The system fills in the result, so this explicit intent has to be mutable.
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
        val result = PendingIntent.getBroadcast(context, JOB, Intent(context, InstallResult::class.java), flags)
        try {
            context.packageManager.packageInstaller.openSession(id).use { it.commit(result.intentSender) }
        } catch (_: Exception) {
            // The session expired or was dropped by the system: the next check downloads it again.
            forget(context)
        }
    }

    fun finished(context: Context, status: Int, session: Int) {
        val staged = state(context).getLong("staged", 0)
        // Abandoning a refused session below reports a second, "aborted" result: only the first one counts.
        if (staged == 0L) return
        forget(context)
        if (status == PackageInstaller.STATUS_SUCCESS) return
        // Includes "the user has to confirm", which a background app cannot ask for.
        state(context).edit().putLong("refused", staged).commit()
        try {
            context.packageManager.packageInstaller.abandonSession(session)
        } catch (_: Exception) {
            // Already gone.
        }
    }

    private fun forget(context: Context) {
        state(context).edit().remove("session").remove("staged").commit()
    }
}

class InstallJob : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        SilentInstall.commit(this)
        return false
    }

    override fun onStopJob(params: JobParameters) = false
}

class InstallResult : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        SilentInstall.finished(
            context,
            intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE),
            intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1),
        )
    }
}

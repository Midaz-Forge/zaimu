package app.selfupdate

import androidx.core.content.FileProvider

/** Own class: the manifest merger would reject a second provider named after the app's `FileProvider`. */
class UpdateFileProvider : FileProvider()

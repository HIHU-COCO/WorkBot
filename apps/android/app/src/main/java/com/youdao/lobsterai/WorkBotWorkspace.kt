package com.youdao.lobsterai

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

@Composable
internal fun WorkBotPairing(link: WorkBotConnection) {
    val login = link.stage == WorkBotConnection.Stage.LOGIN
    val confirming = link.stage == WorkBotConnection.Stage.CHECK
    var password by remember(link.stage) { mutableStateOf("") }
    val enabled = !link.busy && when {
        login -> link.email.isNotBlank() && password.isNotBlank()
        confirming -> true
        else -> true
    }
    Box(Modifier.fillMaxSize().loginBackground(true).safeDrawingPadding().imePadding()
        .verticalScroll(rememberScrollState()), contentAlignment = Alignment.Center) {
        Column(Modifier.widthIn(max = 440.dp).fillMaxWidth().padding(28.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
            LoginBrandLogo(Modifier.size(80.dp), running = link.busy, halo = true)
            Text(when {
                login -> "登录 WorkBot"
                confirming -> "在电脑上确认连接"
                else -> "连接电脑"
            }, style = MaterialTheme.typography.headlineSmall)
            Text(when {
                login -> "使用与电脑端相同的 WorkBot 邮箱账号。"
                confirming -> "请核对电脑与手机上的号码，确认一致后在电脑上点「允许连接」。"
                else -> "在电脑端开启「允许手机连接此电脑」，然后选择同一账号下的在线电脑。"
            }, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (login) {
                OutlinedTextField(link.email, { link.email = it.take(254) }, Modifier.fillMaxWidth(),
                    label = { Text("邮箱") }, singleLine = true, enabled = !link.busy,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email))
                OutlinedTextField(password, { password = it.take(128) }, Modifier.fillMaxWidth(),
                    label = { Text("密码") }, singleLine = true, enabled = !link.busy,
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
            } else if (confirming) {
                Text(link.check, style = MaterialTheme.typography.displayMedium)
            } else {
                if (link.devices.isEmpty()) {
                    Text("暂未发现在线电脑", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                link.devices.forEach { desktop ->
                    DevicePickerRow(desktop, "申请连接", RemoteDesktopVisualState.NEEDS_ACCESS, false,
                        MaterialTheme.colorScheme.primary, largeText = false,
                        allowAccessRequest = !link.busy && desktop.isOnline && desktop.remoteEnabled,
                        onClick = { link.pair(desktop) })
                }
            }
            if (link.notice.isNotBlank()) Text(link.notice, color = MaterialTheme.colorScheme.error)
            Button(enabled = enabled, modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp), onClick = {
                when {
                    login -> { link.login(password); password = "" }
                    confirming -> link.leave()
                    else -> link.refresh()
                }
            }) { Text(if (link.busy) "请稍候…" else if (login) "登录" else if (confirming) "取消连接" else "刷新电脑列表") }
            if (!login && !confirming) TextButton(enabled = !link.busy, onClick = { link.leave(true) }) {
                Text("切换账号")
            }
        }
    }
}

@Composable
internal fun WorkBotWorkspace(link: WorkBotConnection, body: @Composable (open: () -> Unit, task: PhoneTask?) -> Unit) {
    if (link.stage != WorkBotConnection.Stage.TASKS) {
        WorkBotPairing(link)
        return
    }
    val drawer = remember { RevealDrawerState() }
    val scope = rememberCoroutineScope()
    val selected = link.tasks.find { it.id == link.selected }
    val close = { scope.launch { drawer.close() }; Unit }
    fun navigate(id: String) {
        if (!link.awaiting) { link.selected = id; link.notice = ""; close() }
    }
    BackHandler(drawer.isOpen || selected != null) {
        if (drawer.isOpen) close() else navigate("")
    }
    var search by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    AppRevealDrawer(drawer, gesturesEnabled = true, onDragStarted = {}, drawerContent = {
        DrawerContentLayout(hasAgentContent = true, menu = {
            Column(verticalArrangement = Arrangement.spacedBy(DrawerVisuals.menuSpacing)) {
                DrawerBrandBar("搜索任务", { search = !search; query = "" })
                if (search) OutlinedTextField(query, { query = it }, Modifier.fillMaxWidth(),
                    label = { Text("搜索本次任务") }, singleLine = true)
                DrawerMenuRow("新建任务", LobsterIconName.Compose, onClick = { navigate("") })
                DrawerMenuRow("连接电脑", LobsterIconName.Computer, online = link.online,
                    status = if (link.online) "在线" else "重连中", onClick = { link.showConnection = true })
            }
        }, account = {
            TextButton(onClick = { link.showConnection = true }) {
                Text(link.email, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }) {
            Column {
                Text("本次连接的任务", Modifier.padding(12.dp), style = MaterialTheme.typography.labelLarge)
                link.tasks.filter { it.summary.title.contains(query, true) }.forEach { task ->
                    DrawerRecentTaskRow(task.summary.title, selected = task.id == link.selected,
                        loading = task.running, onClick = { navigate(task.id) })
                }
            }
        }
    }) { body({ scope.launch { drawer.open() } }, selected) }
    if (link.showConnection) AlertDialog(onDismissRequest = { link.showConnection = false },
        title = { Text("连接电脑") }, text = {
            Column {
                Text(link.email)
                Text("断开后，已发出的任务继续在电脑上执行。手机将清除本次任务记录。")
                if (link.notice.isNotBlank()) Text(link.notice, color = MaterialTheme.colorScheme.error)
                TextButton(enabled = !link.busy, onClick = { link.leave(true) }) { Text("退出登录") }
            }
        }, confirmButton = { TextButton(enabled = !link.busy, onClick = { link.leave() }) { Text("断开连接") } },
        dismissButton = { TextButton(onClick = { link.showConnection = false }) { Text("取消") } })
}

@Composable
internal fun WorkBotComposer(link: WorkBotConnection, onEditingChanged: ((Boolean) -> Unit)? = null) {
    val task = link.tasks.find { it.id == link.selected }
    val status = when {
        link.notice.isNotEmpty() -> link.notice
        !link.online -> "正在重新连接电脑…"
        link.awaiting -> "等待电脑接收…"
        task?.running == true -> "电脑正在执行，请在电脑上确认权限请求。"
        task?.summary?.runStatus == "error" -> "执行失败，请在电脑上查看详情。"
        else -> ""
    }
    Column(Modifier.navigationBarsPadding().imePadding().padding(horizontal = 14.dp, vertical = 10.dp)) {
        if (status.isNotEmpty()) Text(status, Modifier.padding(bottom = 8.dp), style = MaterialTheme.typography.bodySmall)
        key(link.selected) {
            val id = link.selected
            TaskComposerField(text = link.drafts[id].orEmpty(),
                onTextChange = { if (!link.awaiting) link.drafts[id] = it.take(2400) },
                placeholder = if (task == null) "给电脑发送任务…" else "继续对话…",
                compactHomeLayout = task == null, canSend = link.online && !link.awaiting && task?.running != true && !link.busy,
                onAttachment = {}, attachmentEnabled = false, onVoice = {}, canStartVoiceInput = false,
                onEditingChanged = onEditingChanged, onSend = link::send)
        }
    }
}

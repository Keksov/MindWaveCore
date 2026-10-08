<template>
  <router-view />
</template>

<script setup lang="ts">
import { onMounted } from 'vue'
import { wsService } from '@hostkit/ws/ws'

onMounted(() => {
  wsService.init()
})
</script>

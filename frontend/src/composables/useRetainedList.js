import { ref, watch } from 'vue'
import { useRoute } from 'vue-router'

const revisions = {
  PartList: ref(0),
  JewelryList: ref(0),
}

export function invalidateRetainedList(name) {
  revisions[name].value++
}

export function useRetainedList(name, load) {
  const route = useRoute()
  let loadedRevision
  watch([() => route.name, revisions[name]], async ([routeName, revision]) => {
    if (routeName !== name || loadedRevision === revision) return
    const background = loadedRevision !== undefined
    loadedRevision = revision
    try {
      await load(background)
    } catch (error) {
      if (loadedRevision === revision) loadedRevision = undefined
      throw error
    }
  }, { immediate: true, flush: 'post' })
}
